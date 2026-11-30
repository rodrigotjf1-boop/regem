// Cenários do PC DA LOJA da auditoria de Impressão, rodada 2 (29/11/2026) — as peças que a estação, o agente e o daemon
// dividem (edge/escpos.mjs, edge/impressos-sem-registro.mjs, edge/impressora-estado.mjs). Roda em Node puro (os módulos são
// ESM e o jest do backend é CommonJS): imprime UM JSON com o resultado de cada cenário, e o pc-da-loja-r2.spec.ts confere.
// Não usa banco, impressora nem PowerShell de verdade.
import { EventEmitter } from 'node:events';
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  memoriaDeImpressos, viasDaRetomada, relogioMonotono, enviarRawWindows, moduloDoQr, versaoDoQr, renderEscpos,
  linhasDuasColunas, alvoDaReimpressao, MARCA_DE_REIMPRESSAO, alvoDaReimpressaoOuRecusa, depoisDoCupom, reservaConferida,
  corpoDoAvisoDoAgente, avisoAceito,
} from '../../../edge/escpos.mjs';
import { registroLocal } from '../../../edge/impressos-sem-registro.mjs';
import { estadoParaAnotar } from '../../../edge/impressora-estado.mjs';
import { MARCA_REIMPRESSAO } from '../../../edge/impressao-fila.mjs';

const pasta = mkdtempSync(join(tmpdir(), 'pc-da-loja-r2-'));
const r = {};
const esperar = (ms) => new Promise((ok) => setTimeout(ok, ms));
// Os avisos de "não gravei" dos módulos saem no stderr — o JSON do resultado é a ÚLTIMA linha do stdout.
console.error = () => undefined;

try {
  // ---- IMP-R2-07: a compactação não tira o cupom que ainda pode voltar ----
  {
    const arq = join(pasta, 'memoria.log');
    const m = memoriaDeImpressos(arq);
    for (let i = 0; i < 10_001; i++) m.lembrar(`job-${i}`);
    m.compactar(); // a compactação de antes guardava só os 5.000 mais novos
    const depois = memoriaDeImpressos(arq); // o serviço reiniciou
    r.compactacao = { primeiro: depois.tem('job-0'), ultimo: depois.tem('job-10000'), tamanho: depois.tamanho() };
    // Passada a janela de 48 h, a compactação tira o CONFIRMADO (o arquivo não cresce para sempre).
    let agora = Date.now();
    const curta = memoriaDeImpressos(join(pasta, 'janela.log'), { janelaMs: 1000, agora: () => agora, limiteDoArquivo: 10 });
    for (let i = 0; i < 5; i++) {
      curta.lembrar(`velho-${i}`);
      curta.confirmado(`velho-${i}`);
    }
    agora += 5000;
    for (let i = 0; i < 20; i++) curta.lembrar(`novo-${i}`);
    r.janela = { velho: curta.tem('velho-0'), novo: curta.tem('novo-19'), tamanho: curta.tamanho() };
  }

  // ---- IMP-R2-07 (conferência da rodada 2): confirmado × sem confirmação ----
  // O "impresso" que o servidor não aceitou fica 35 dias (a fila antiga da estação reentrega até 30 dias + 2); o confirmado sai
  // com 48 h. Compactar + reiniciar + reentregar o 1º id.
  {
    const arq = join(pasta, 'confirmacao.log');
    let agora = 1_000_000_000_000;
    const DIA = 24 * 60 * 60 * 1000;
    writeFileSync(arq, `antigo\t${agora}\n`); // linha no formato de antes (sem saber se confirmou)
    const m = memoriaDeImpressos(arq, { agora: () => agora });
    m.lembrar('sem-ack'); // o papel saiu e as 3 confirmações falharam
    m.lembrar('com-ack');
    m.confirmado('com-ack');
    agora += 3 * DIA;
    m.compactar();
    const depois3 = memoriaDeImpressos(arq, { agora: () => agora }); // o serviço reiniciou
    const tres = { semAck: depois3.tem('sem-ack'), comAck: depois3.tem('com-ack'), antigo: depois3.tem('antigo'), semConfirmacao: depois3.semConfirmacao('sem-ack') };
    agora += 33 * DIA; // 36 dias
    depois3.compactar();
    const depois36 = memoriaDeImpressos(arq, { agora: () => agora });
    r.confirmacao = { tres, trintaESeis: { semAck: depois36.tem('sem-ack'), antigo: depois36.tem('antigo'), tamanho: depois36.tamanho() } };
  }

  // ---- DP-2: a USB que travou não fecha a pausa — o cupom seguinte volta sem ser enviado ----
  {
    const preso = () => () => {
      const c = new EventEmitter();
      c.stderr = new EventEmitter();
      c.kill = () => true;
      return c; // nunca emite 'close'
    };
    const fila = ['cupom-1', 'cupom-2'];
    const enviados = [];
    const devolvidos = [];
    let pausa = null;
    let primeiro = null;
    while (fila.length) {
      const id = fila.shift();
      enviados.push(id);
      const w = await enviarRawWindows({ ps1: 'x', dispositivo: 'USB-A', buffer: Buffer.from(id), limiteMs: 100, pasta, iniciar: preso() });
      primeiro ??= w;
      const depois = depoisDoCupom(w.travou ? 'travou' : 'ok');
      if (depois.pausa) pausa = depois.pausa;
      if (depois.devolverResto) devolvidos.push(...fila.splice(0));
    }
    r.travouPausa = {
      enviados, devolvidos, pausa, primeiro: { saiu: primeiro.saiu, incerta: primeiro.incerta, travou: primeiro.travou },
      regras: Object.fromEntries(['ok', 'travou', 'falha', 'parada', 'pulado', 'config'].map((x) => [x, depoisDoCupom(x)])),
    };
  }

  // ---- IMP-R2-10 (conferência da rodada 2): a reserva conferida no servidor antes de enviar ----
  {
    let t = 0;
    const relogio = () => t;
    const contador = { n: 0 };
    const comResposta = (resp, c = { n: 0 }) => async () => {
      c.n++;
      if (resp instanceof Error) throw resp;
      return resp;
    };
    // Resposta demorada: o cupom chegou há 99 s pelo relógio do PC — quem decide é o servidor, não o relógio.
    const compat = { semRotaEm: null };
    const minha = reservaConferida({ renovar: comResposta({ status: 200, ok: true }, contador), recebidoEm: -99_000, compat, relogio });
    const a1 = await minha();
    t = 30_000;
    const a2 = await minha(); // dentro dos 60 s: não pergunta de novo
    const perguntasEm30s = contador.n;
    t = 61_000;
    const a3 = await minha(); // passou de 60 s: pergunta de novo
    const deOutro = reservaConferida({ renovar: comResposta({ status: 200, ok: false }), recebidoEm: 0, compat: { semRotaEm: null }, relogio });
    const semRede = reservaConferida({ renovar: comResposta(new Error('ECONNRESET')), recebidoEm: 0, compat: { semRotaEm: null }, relogio, esperaMs: 1 });
    // Um soluço de rede: a 2ª tentativa curta resolve (sem ela, o cupom esperaria a reserva vencer e sairia marcado).
    let jaFalhou = false;
    const soluco = reservaConferida({
      renovar: async () => {
        if (!jaFalhou) {
          jaFalhou = true;
          throw new Error('ECONNRESET');
        }
        return { status: 200, ok: true };
      },
      recebidoEm: 0, compat: { semRotaEm: null }, relogio, esperaMs: 1,
    });
    const recusada = reservaConferida({ renovar: comResposta({ status: 401, ok: false }), recebidoEm: 0, compat: { semRotaEm: null }, relogio });
    // Servidor antigo (404): o relógio monotônico de antes — e não pergunta de novo por 10 min.
    t = 0;
    const compatAntigo = { semRotaEm: null };
    const doAntigo = { n: 0 };
    const antigoNovo = reservaConferida({ renovar: comResposta({ status: 404, ok: false }, doAntigo), recebidoEm: 0, compat: compatAntigo, relogio });
    const antigo1 = await antigoNovo();
    t = 101_000;
    const antigo2 = await antigoNovo();
    // Relógio do Windows adiantado ou atrasado 1 h: nada muda (o relógio da reserva é o monotônico; a validade é do servidor).
    const real = Date.now;
    Date.now = () => real() + 3_600_000;
    const adiantado = await reservaConferida({ renovar: async () => ({ status: 200, ok: true }), recebidoEm: relogioMonotono(), compat: { semRotaEm: null } })();
    Date.now = () => real() - 3_600_000;
    const atrasadoSemRota = await reservaConferida({ renovar: async () => ({ status: 404 }), recebidoEm: relogioMonotono(), compat: { semRotaEm: null } })();
    Date.now = real;
    r.reserva = {
      demorada: [a1, a2, a3], perguntasEm30s, perguntasEm61s: contador.n,
      deOutro: await deOutro(), semRede: await semRede(), soluco: await soluco(), recusada: await recusada(),
      antigo: [antigo1, antigo2], perguntasDoAntigo: doAntigo.n, semRotaMarcado: compatAntigo.semRotaEm !== null,
      adiantado, atrasadoSemRota,
    };
  }

  // ---- IMP-R2-08 (conferência da rodada 2): "Reimprimir o último" conferido no servidor ----
  {
    const ultimo = { conexao: 'local', dispositivo: 'USB-A', host: null, impressora: 'Caixa', largura: 80, codepage: 'cp850' };
    const agora = 1_000_000;
    const caso = (lista, opts) => alvoDaReimpressaoOuRecusa(ultimo, lista, 'imp-1', { agora, ...opts });
    r.reimpressaoConferida = {
      usbTrocada: caso([{ id: 'imp-1', nome: 'Caixa', conexao: 'local', dispositivo: 'USB-B' }], { batidaOk: true, listaEm: agora }),
      ipTrocado: caso([{ id: 'imp-1', nome: 'Caixa', conexao: 'rede', host: '10.0.0.9', porta: 9100 }], { batidaOk: true, listaEm: agora }),
      foraDaLista: caso([{ id: 'outra', nome: 'Outra', conexao: 'rede', host: '10.0.0.5' }], { batidaOk: true, listaEm: agora }),
      desativada: caso([{ id: 'imp-1', nome: 'Caixa', conexao: 'local', dispositivo: 'USB-B', ativo: false }], { batidaOk: true, listaEm: agora }),
      listaVelhaSemBatida: caso([{ id: 'imp-1', nome: 'Caixa', conexao: 'local', dispositivo: 'USB-A' }], { batidaOk: false, listaEm: agora - 3 * 60_000 }),
      nuncaLeuSemBatida: caso([], { batidaOk: false, listaEm: null }),
      listaDeUmMinutoSemBatida: caso([{ id: 'imp-1', nome: 'Caixa', conexao: 'local', dispositivo: 'USB-B' }], { batidaOk: false, listaEm: agora - 60_000 }),
    };
  }

  // ---- IMP-R1-04 (conferência da rodada 2): o aviso de ERRO do agente diz a máquina ----
  r.avisoDoAgente = {
    erro: corpoDoAvisoDoAgente({ ok: false, maquina: 'CAIXA-A', erro: 'a conexão caiu', definitivo: false, parcial: true }),
    impresso: corpoDoAvisoDoAgente({ ok: true, maquina: 'CAIXA-A' }),
    aceito: [avisoAceito(200, { ok: true }), avisoAceito(200, { ok: true, ignorado: true }), avisoAceito(404, null), avisoAceito(201, null)],
  };

  // ---- IMP-R1-07: quantas vias saíram, por id, sobrevive ao reinício ----
  {
    const arq = join(pasta, 'parcial.log');
    writeFileSync(arq, `antigo\t${Date.now()}\n`); // linha no formato de antes
    const m = memoriaDeImpressos(arq);
    m.lembrarParcial('j1', 1);
    const depois = memoriaDeImpressos(arq);
    r.parcial = {
      formatoAntigo: depois.tem('antigo'),
      jaSairam: depois.parcial('j1'),
      semMarca: viasDaRetomada('cupom', 2, depois.parcial('j1')),
      comMarca: viasDaRetomada(`${MARCA_DE_REIMPRESSAO}\ncupom`, 2, depois.parcial('j1')),
      nada: viasDaRetomada('cupom', 2, 0),
      todas: viasDaRetomada('cupom', 2, 2),
    };
    depois.lembrar('j1');
    const fim = memoriaDeImpressos(arq);
    r.parcial.depoisDeSair = { tem: fim.tem('j1'), parcial: fim.parcial('j1') };
    r.marcaIgual = MARCA_DE_REIMPRESSAO === MARCA_REIMPRESSAO;
  }

  // ---- IMP-R2-09: o PowerShell que não termina não prende a fila ----
  {
    const filho = (aoIniciar) => () => {
      const c = new EventEmitter();
      c.stderr = new EventEmitter();
      c.matou = false;
      c.kill = () => {
        c.matou = true;
        return true;
      };
      setTimeout(() => aoIniciar(c), 5);
      return c;
    };
    let preso;
    const ini = relogioMonotono();
    const travou = await enviarRawWindows({
      ps1: 'raw-print.ps1', dispositivo: 'USB-A', buffer: Buffer.from('cupom'), limiteMs: 150, pasta,
      iniciar: filho((c) => (preso = c)), // nunca emite 'close'
    });
    r.travou = { ...travou, matou: preso.matou, ms: Math.round(relogioMonotono() - ini), sobrouArquivo: readdirSync(pasta).some((f) => f.endsWith('.bin')) };
    r.normal = await enviarRawWindows({ ps1: 'x', dispositivo: 'USB-A', buffer: Buffer.from('c'), limiteMs: 2000, pasta, iniciar: filho((c) => c.emit('close', 0)) });
    r.codigo3 = await enviarRawWindows({ ps1: 'x', dispositivo: 'USB-A', buffer: Buffer.from('c'), limiteMs: 2000, pasta, iniciar: filho((c) => c.emit('close', 3)) });
    try {
      await enviarRawWindows({
        ps1: 'x', dispositivo: 'USB-A', buffer: Buffer.from('c'), limiteMs: 2000, pasta,
        iniciar: filho((c) => {
          c.stderr.emit('data', Buffer.from('OpenPrinter falhou'));
          c.emit('close', 1);
        }),
      });
      r.falhou = { rejeitou: null };
    } catch (e) {
      r.falhou = { rejeitou: String(e?.message ?? e) };
    }
  }

  // ---- IMP-R2-10: o relógio da reserva não anda para trás com a hora do Windows ----
  {
    const real = Date.now;
    const a = relogioMonotono();
    const antesNoRelogio = Date.now();
    Date.now = () => real() - 90_000; // o Windows acertou a hora 90 s para trás
    await esperar(40);
    r.relogio = { decorrido: Math.round(relogioMonotono() - a), peloRelogioDoSistema: Date.now() - antesNoRelogio };
    Date.now = real;
  }

  // ---- IMP-R2-11: o QR cabe na bobina ----
  {
    const tamanhoNoCupom = (buf) => {
      for (let i = 0; i + 7 < buf.length; i++) {
        if (buf[i] === 0x1d && buf[i + 1] === 0x28 && buf[i + 2] === 0x6b && buf[i + 5] === 0x31 && buf[i + 6] === 0x43) return buf[i + 7];
      }
      return null;
    };
    const contingencia = 'https://www.fazenda.rj.gov.br/nfce/qrcode?p=' + 'A'.repeat(456 - 44);
    const online = 'https://www.fazenda.rj.gov.br/nfce/qrcode?p=' + 'B'.repeat(100 - 44);
    const caso = (dados, largura) => {
      const modulo = tamanhoNoCupom(renderEscpos(`@QR:${dados}`, largura));
      const v = versaoDoQr(dados.length);
      return { modulo, versao: v, larguraEmPontos: modulo * (17 + 4 * v) };
    };
    r.qr = {
      contingencia58: caso(contingencia, 58),
      contingencia80: caso(contingencia, 80),
      online58: caso(online, 58),
      naoCabe58: moduloDoQr(3000, 58),
      textoQuandoNaoCabe: renderEscpos(`@QR:${'C'.repeat(3000)}`, 58).toString('latin1').includes('QR nao cabe no papel de 58 mm'),
    };
  }

  // ---- IMP-R2-12: o endereço longo agrupado à direita não perde o fim ----
  {
    const endereco = 'Rua das Laranjeiras, 120, bloco Azul, apto 204';
    r.duasColunas = {
      em58: linhasDuasColunas('ANA CLIENTE', endereco, 32),
      em80: linhasDuasColunas('ANA CLIENTE', endereco, 48),
      preco58: linhasDuasColunas('2x Coca-Cola lata 350ml gelada', '14,90', 32),
      curta: linhasDuasColunas('Total', 'R$ 25,00', 32),
    };
  }

  // ---- IMP-R2-08: o "Reimprimir o último" vai para a configuração ATUAL ----
  r.reimpressao = alvoDaReimpressao(
    { conexao: 'local', dispositivo: 'USB-A', impressora: 'Caixa', largura: 80, linguagem: 'escpos', codepage: 'cp850' },
    { id: 'imp-1', nome: 'Caixa', conexao: 'local', dispositivo: 'USB-B', largura: 58 },
  );

  // ---- IMP-R2-14: a via "pronta" depois de uma incerta não apaga o aviso ----
  r.anotar = {
    prontaDepoisDeIncerta: estadoParaAnotar(true, { informa: true, estado: 'pronta' }),
    prontaSozinha: estadoParaAnotar(false, { informa: true, estado: 'pronta' }),
    semPapelDepoisDeIncerta: estadoParaAnotar(true, { informa: true, estado: 'sem_papel' }),
    naoInforma: estadoParaAnotar(false, { informa: false }),
  };

  // ---- IMP-R1-03: o recibo do cupom que saiu sem registro vai para a RESERVA quando a pasta dos logs falha ----
  {
    const bloqueio = join(pasta, 'logs-e-um-arquivo');
    writeFileSync(bloqueio, 'não é pasta'); // a pasta dos logs não pode ser criada
    const principal = join(bloqueio, 'sub', 'saiu.json');
    const reserva = join(pasta, 'reserva', 'saiu.json');
    const reg = registroLocal(principal, { reserva });
    const gravou = reg.guardar('job-1');
    const depois = registroLocal(principal, { reserva }); // o serviço reiniciou
    // Os dois lugares falham: guardar diz "não ficou em disco"; quando o disco volta, persistir() grava.
    const ruim = join(pasta, 'reserva-e-arquivo');
    writeFileSync(ruim, 'x');
    const reg2 = registroLocal(principal, { reserva: join(ruim, 'saiu.json') });
    const gravou2 = reg2.guardar('job-2');
    const pendente = reg2.pendenteDeDisco();
    rmSync(ruim);
    const persistiu = reg2.persistir();
    const depois2 = registroLocal(principal, { reserva: join(ruim, 'saiu.json') });
    r.recibo = { gravou, temDepoisDoReinicio: depois.tem('job-1'), gravou2, pendente, persistiu, tem2: depois2.tem('job-2'), existeReserva: existsSync(reserva) };
  }
} finally {
  rmSync(pasta, { recursive: true, force: true });
}

process.stdout.write(JSON.stringify(r) + '\n');
