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

  it('os três programas usam as peças novas (nenhuma cópia antiga ficou para trás)', () => {
    const daemon = fonte('impressao-daemon.mjs');
    expect(daemon).toMatch(/enviarRawWindows\(\{ ps1: RAW_PS1, dispositivo, buffer \}\)/);
    expect(daemon).toMatch(/estadoParaAnotar\(incerta, r\)/);
    expect(daemon).toMatch(/registroLocal\([\s\S]{0,200}?\{\s*reserva:/);
    expect(daemon).toMatch(/saiuSemRegistro\.persistir\(\)/);

    for (const arq of ['estacao-impressao.mjs', 'print-agent.mjs']) {
      const s = fonte(arq);
      expect(s).toMatch(/memoriaDeImpressos\(MEMORIA\)/);
      expect(s).toMatch(/viasDaRetomada\(job\.conteudo, job\.vias, jaSairam\)/);
      expect(s).toMatch(/memoria\.lembrarParcial\(job\.id/);
      expect(s).toMatch(/relogioMonotono\(\) - recebidoEm > RESERVA_UTIL_MS/);
      expect(s).toMatch(/const recebidoEm = relogioMonotono\(\);/);
      expect(s).toMatch(/enviarRawWindows\(\{ ps1: RAW_PS1, dispositivo, buffer \}\)/);
      expect(s).not.toMatch(/\.slice\(-5000\)/);
      expect(s).not.toMatch(/Date\.now\(\) - recebidoEm/);
    }
    const estacao = fonte('estacao-impressao.mjs');
    expect(estacao).toMatch(/const alvo = alvoDaReimpressao\(u, atual\);/);
    expect(estacao).toMatch(/await enviarUma\(alvo, id, conteudo\);/);
    expect(estacao).toMatch(/estadoParaAnotar\(!!incerta, r\)/);
  });
});
