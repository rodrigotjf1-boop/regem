import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O PC DA LOJA — auditoria de Impressão, rodada 2 (29/11/2026). As peças que a estação, o agente das lojas em modo nuvem e o
// worker do servidor dividem (edge/escpos.mjs, impressos-sem-registro.mjs, impressora-estado.mjs) rodam em Node puro no
// pc-da-loja-r2.cenarios.mjs; aqui se confere o resultado e que os três programas usam essas peças (não cópias antigas).
const EDGE = join(__dirname, '..', '..', '..', 'edge');
const fonte = (arq: string) => readFileSync(join(EDGE, arq), 'utf8');

describe('PC da loja — auditoria de Impressão, rodada 2', () => {
  let r: any;
  beforeAll(() => {
    const p = spawnSync(process.execPath, [join(__dirname, 'pc-da-loja-r2.cenarios.mjs')], { encoding: 'utf8', timeout: 60_000 });
    if (p.status !== 0) throw new Error(`cenários falharam: ${p.stderr || p.error}`);
    r = JSON.parse(p.stdout.trim().split('\n').pop()!);
  });

  // A compactação guardava só os 5.000 mais novos: o cupom de antes, ainda dentro das 48 h, saía do arquivo e — reiniciado o
  // serviço e reentregue pelo servidor — imprimia de novo.
  it('IMP-R2-07: compactar a memória não tira o cupom que ainda pode voltar; só o que passou da janela', () => {
    expect(r.compactacao).toEqual({ primeiro: true, ultimo: true, tamanho: 10001 });
    expect(r.janela).toEqual({ velho: false, novo: true, tamanho: 20 });
  });

  // Com as três notificações de "parte saiu" perdidas, o cupom voltava sem a marca e as duas vias saíam de novo (três originais).
  it('IMP-R1-07: o PC lembra quantas vias saíram; a volta SEM a marca imprime só o resto, COM a marca o conjunto', () => {
    expect(r.parcial).toEqual({
      formatoAntigo: true, jaSairam: 1, semMarca: 1, comMarca: 2, nada: 2, todas: 0,
      depoisDeSair: { tem: true, parcial: 0 },
    });
    expect(r.marcaIgual).toBe(true); // a marca do PC é a mesma que o servidor põe (impressao-fila.mjs)
  });

  it('IMP-R2-09: o PowerShell que não termina é encerrado no prazo e a via conta como saída incerta (não repete; a fila segue)', () => {
    expect(r.travou).toMatchObject({ saiu: true, incerta: true, travou: true, matou: true, sobrouArquivo: false });
    expect(r.travou.detalhe).toMatch(/confira/);
    expect(r.travou.ms).toBeLessThan(1500);
    expect(r.normal).toEqual({ saiu: true, incerta: false });
    expect(r.codigo3).toMatchObject({ saiu: true, incerta: true });
    expect(r.falhou.rejeitou).toMatch(/OpenPrinter/);
  });

  it('IMP-R2-10: o tempo de espera da reserva não volta quando o Windows acerta a hora para trás', () => {
    expect(r.relogio.peloRelogioDoSistema).toBeLessThan(-80_000); // o relógio do sistema "voltou" 90 s
    expect(r.relogio.decorrido).toBeGreaterThanOrEqual(35); // o da reserva andou os ~40 ms de verdade
  });

  it('IMP-R2-11: o QR da contingência cabe nos 384 pontos do 58 mm; o online segue com 6; o que não cabe vira texto', () => {
    expect(r.qr.contingencia58.larguraEmPontos).toBeLessThanOrEqual(384);
    expect(r.qr.contingencia58.modulo).toBeGreaterThanOrEqual(2);
    expect(r.qr.contingencia80.larguraEmPontos).toBeLessThanOrEqual(576);
    expect(r.qr.online58).toMatchObject({ modulo: 6 });
    expect(r.qr.naoCabe58).toBe(0);
    expect(r.qr.textoQuandoNaoCabe).toBe(true);
  });

  it('IMP-R2-12: o endereço agrupado à direita sai inteiro nas linhas de baixo; o preço curto continua à direita (IMP-R1-14)', () => {
    for (const [linhas, cols] of [[r.duasColunas.em58, 32], [r.duasColunas.em80, 48]] as [string[], number][]) {
      const junto = linhas.join(' ');
      expect(junto).toContain('120');
      expect(junto).toContain('apto 204');
      expect(linhas.every((l) => l.length <= cols)).toBe(true);
    }
    expect(r.duasColunas.preco58[r.duasColunas.preco58.length - 1]).toMatch(/14,90$/);
    expect(r.duasColunas.curta).toEqual(['Total                   R$ 25,00']);
  });

  it('IMP-R2-08: o "Reimprimir o último" vai para a fila do Windows ATUAL da impressora (USB-B), não a guardada (USB-A)', () => {
    expect(r.reimpressao).toMatchObject({ conexao: 'local', dispositivo: 'USB-B', largura: 58, codepage: 'cp850' });
  });

  it('IMP-R2-14: com uma via incerta no cupom, o "pronta" da seguinte não é anotado (o aviso de conferir fica)', () => {
    expect(r.anotar).toEqual({ prontaDepoisDeIncerta: null, prontaSozinha: 'pronta', semPapelDepoisDeIncerta: 'sem_papel', naoInforma: null });
  });

  it('IMP-R1-03: a pasta dos logs falha → o recibo vai para a reserva e sobrevive ao reinício; os dois falham → avisa e grava depois', () => {
    expect(r.recibo).toEqual({ gravou: true, temDepoisDoReinicio: true, gravou2: false, pendente: true, persistiu: true, tem2: true, existeReserva: true });
  });

  // Conferência da rodada 2 (30/11/2026) ------------------------------------------------------------------------------------

  // A janela fixa de 48 h valia para todos — mas o "impresso" que o servidor não aceitou volta por até 30 dias (fila antiga da
  // estação) ou ~72 h (pendente sem estação). Compactar + reiniciar + reentregar.
  it('IMP-R2-07: o id SEM confirmação fica 35 dias (sobrevive à compactação e ao reinício); o confirmado sai com 48 h', () => {
    expect(r.confirmacao).toEqual({
      tres: { semAck: true, comAck: false, antigo: true, semConfirmacao: true }, // a linha de antes vale como "sem confirmação"
      trintaESeis: { semAck: false, antigo: false, tamanho: 0 },
    });
  });

  it('DP-2: a via USB que estoura o prazo conta como saída incerta, mas a impressora PAUSA e o cupom seguinte volta sem sair', () => {
    expect(r.travouPausa).toMatchObject({
      enviados: ['cupom-1'], devolvidos: ['cupom-2'], pausa: 'sem_resposta', primeiro: { saiu: true, incerta: true, travou: true },
    });
    expect(r.travouPausa.regras.ok).toEqual({ fecharPausa: true, pausa: null, devolverResto: false });
    expect(r.travouPausa.regras.travou).toEqual({ fecharPausa: false, pausa: 'sem_resposta', devolverResto: true }); // antes fechava
    expect(r.travouPausa.regras.parada).toMatchObject({ pausa: 'parada', devolverResto: true });
    expect(r.travouPausa.regras.pulado).toEqual({ fecharPausa: false, pausa: null, devolverResto: false });
  });

  it('IMP-R2-10: o PC confere a reserva NO SERVIDOR antes de enviar (e a cada 60 s); servidor antigo → o relógio monotônico', () => {
    // Resposta da fila demorada (99 s pelo relógio do PC): quem decide é o servidor; pergunta de novo depois de 60 s.
    expect(r.reserva).toMatchObject({ demorada: [true, true, true], perguntasEm30s: 1, perguntasEm61s: 2 });
    // A reserva passou a outro PC (ok:false), a rede caiu, a credencial foi recusada: não envia. Um soluço só: a 2ª tentativa vale.
    expect(r.reserva).toMatchObject({ deOutro: false, semRede: false, recusada: false, soluco: true });
    // Servidor sem a rota (404): vale o relógio de antes (101 s > 100 s = não envia) e não pergunta de novo a cada cupom.
    expect(r.reserva).toMatchObject({ antigo: [true, false], perguntasDoAntigo: 1, semRotaMarcado: true });
    // Relógio do Windows adiantado ou atrasado 1 h: nada muda.
    expect(r.reserva).toMatchObject({ adiantado: true, atrasadoSemRota: true });
  });

  it('IMP-R2-08: o "Reimprimir o último" confere no servidor — USB e IP de agora; fora da estação, desativada ou sem conferir: recusa', () => {
    const c = r.reimpressaoConferida;
    expect(c.usbTrocada.alvo).toMatchObject({ conexao: 'local', dispositivo: 'USB-B' });
    expect(c.ipTrocado.alvo).toMatchObject({ conexao: 'rede', host: '10.0.0.9', porta: 9100 });
    expect(c.foraDaLista.recusa).toMatch(/não está mais ligada nesta estação/);
    expect(c.desativada.recusa).toMatch(/não está mais ligada nesta estação/);
    expect(c.listaVelhaSemBatida.recusa).toMatch(/tente de novo/);
    expect(c.nuncaLeuSemBatida.recusa).toMatch(/tente de novo/);
    expect(c.listaDeUmMinutoSemBatida.alvo).toMatchObject({ dispositivo: 'USB-B' }); // a batida falhou, mas a lista é de 1 min
  });

  it('IMP-R1-04: o aviso de ERRO do agente leva a máquina (como o "impresso"); só o 2xx não ignorado confirma a memória', () => {
    expect(r.avisoDoAgente.erro).toEqual({ maquina: 'CAIXA-A', erro: 'a conexão caiu', definitivo: false, parcial: true });
    expect(r.avisoDoAgente.impresso).toEqual({ maquina: 'CAIXA-A' });
    expect(r.avisoDoAgente.aceito).toEqual([true, false, false, true]);
  });

  it('os três programas usam as peças novas (nenhuma cópia antiga ficou para trás)', () => {
    const daemon = fonte('impressao-daemon.mjs');
    expect(daemon).toMatch(/enviarRawWindows\(\{ ps1: RAW_PS1, dispositivo, buffer \}\)/);
    expect(daemon).toMatch(/estadoParaAnotar\(incerta, r\)/);
    expect(daemon).toMatch(/registroLocal\([\s\S]{0,200}?\{\s*reserva:/);
    expect(daemon).toMatch(/saiuSemRegistro\.persistir\(\)/);
    // A chave '-' (trabalho sem impressora) nunca vai na lista `$3::uuid[]` da reserva (o cast derrubava a reserva).
    expect(daemon).toMatch(/for \(const \[id, f\] of filas\) if \(id !== '-' && \(f\.rodando \|\| f\.jobs\.length\)\) ids\.push\(id\);/);

    for (const arq of ['estacao-impressao.mjs', 'print-agent.mjs']) {
      const s = fonte(arq);
      expect(s).toMatch(/memoriaDeImpressos\(MEMORIA\)/);
      // Rodada 4 (IMP-R1-07): a retomada pela regra comum (`retomadaDoCupom`, que usa `viasDaRetomada`), com a via interrompida.
      expect(s).toMatch(/retomadaDoCupom\(\{ conteudo: job\.conteudo, vias: job\.vias, jaSairam: memoria\.parcial\(job\.id\), interrompida: memoria\.interrompida\(job\.id\) \}\)/);
      expect(s).toMatch(/memoria\.lembrarParcial\(job\.id/);
      expect(s).toMatch(/const recebidoEm = relogioMonotono\(\);/);
      expect(s).toMatch(/enviarRawWindows\(\{ ps1: RAW_PS1, dispositivo, buffer \}\)/);
      expect(s).not.toMatch(/\.slice\(-5000\)/);
      expect(s).not.toMatch(/Date\.now\(\) - recebidoEm/);
      // IMP-R2-10: a reserva conferida no servidor antes da 1ª via e antes de cada via seguinte.
      // Rodada 3 (IMP-R3-02): o trabalho inteiro vai para a renovação e o aviso — eles levam a marca da tentativa.
      expect(s).toMatch(/const reservaMinha = reservaConferida\(\{ renovar: \(\) => renovarReserva\(job\), recebidoEm, compat: compatDaReserva, utilMs: RESERVA_UTIL_MS \}\);\s*if \(!\(await reservaMinha\(\)\)\) return 'pulado';/);
      expect(s).toMatch(/while \(enviadas < vias\) \{\s*if \(!\(await reservaMinha\(\)\)\) \{ perdeu = true; break; \}/);
      expect(s).toMatch(/\/impressao\/\$\{job\.id\}\/renovar/);
      // IMP-R2-07: o "impresso" aceito confirma a memória.
      expect(s).toMatch(/memoria\.confirmado\(job\.id\)/);
      // Rodada 4 (IMP-R4-06): a confirmação do que já saiu repete a incerteza guardada no recibo.
      expect(s).toMatch(/if \(memoria\.tem\(job\.id\)\) \{[\s\S]{0,400}?await confirmarImpresso\(job(, memoria\.incerta\(job\.id\))?\);\s*return 'ok';/);
    }
    // DP-2: os três programas devolvem 'travou' e decidem a pausa por `depoisDoCupom` (o 'travou' não fecha a pausa).
    for (const arq of ['estacao-impressao.mjs', 'print-agent.mjs', 'impressao-daemon.mjs']) {
      const s = fonte(arq);
      expect(s).toMatch(/if \(w\?\.travou\) travou = true;/);
      expect(s).toMatch(/return travou \? 'travou' : 'ok';/);
      expect(s).toMatch(/const depois = depoisDoCupom\(r\);\s*if \(depois\.fecharPausa\)/);
      expect(s).not.toMatch(/if \(r === 'ok'\) (disjuntor|pausa)\.delete\(chave\);/);
    }
    // IMP-R1-04: o agente monta os avisos pela peça comum (o erro leva a máquina).
    expect(fonte('print-agent.mjs')).toMatch(/JSON\.stringify\(corpoDoAvisoDoAgente\(\{ ok, maquina: MAQUINA, erro, definitivo, parcial, tentativa: job\.tentativa, incerta \}\)\)/);
    const estacao = fonte('estacao-impressao.mjs');
    // IMP-R2-08: bate antes de reimprimir e decide pela peça comum.
    expect(estacao).toMatch(/const batidaOk = await bater\(\);\s*const decisao = alvoDaReimpressaoOuRecusa\(u, impressorasDaEstacao, id, \{ batidaOk, listaEm: impressorasEm, agora: relogioMonotono\(\) \}\);/);
    expect(estacao).toMatch(/await enviarUma\(alvo, id, conteudo\);/);
    expect(estacao).toMatch(/estadoParaAnotar\(!!incerta, r\)/);
  });
});
