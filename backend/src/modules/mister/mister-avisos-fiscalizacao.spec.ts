// Os avisos de quando o fiscal chega (QF1 e QF2): o que sai, quando sai, quando lembra, quando para e quem recebe. A volta com o banco está em
// `fiscalizacao/avisos-pg.teste-spec.ts`; as frases da visita, em `fiscalizacao/visita.frases.spec.ts`.
import { somarDias } from '../../common/data';
import { ehDaLei } from '../vencimentos/vencimentos.regras';
import { areaDoAviso } from './mister-areas';
import { deveEscrever, grupoEscritoDoTipo } from './mister-avisos-escritos';
import {
  AVISOS_DA_FISCALIZACAO, chaveDaVisita, ehAvisoDaFiscalizacao, fechouNaFiscalizacao, fiscalizacaoPodeIrA, semRespostaNaFiscalizacao, situacaoDaDecisao, situacaoDaVisita, situacaoDoPapelQueEspera,
  type DecisaoQueFalta, type PapelQueEspera, type VisitaParaAvisar,
} from './mister-avisos-fiscalizacao';
import { conferirRegras, destinosAceitos, regraQueVale, textoDoAviso, textoDoLembrete, TIPOS_DE_AVISO, type Situacao } from './mister-avisos.regras';
import { GRUPOS_DE_AVISO_ESCRITO } from './mister-conversa-config.service';
import { ehAvisoObrigatorio } from './mister-travas';

const SP = 'America/Sao_Paulo';
const HOJE = '2027-04-08';
const as = (hora: string, dia = HOJE): Date => new Date(`${dia}T${hora}:00-03:00`);
const T = '7d1f0c52-0000-4000-8000-000000000001';
const NORTE = '7d1f0c52-0000-4000-8000-000000000002';
const ID = '7d1f0c52-0000-4000-8000-000000000003';
const daLoja = { tenantId: T, lojaId: NORTE, loja: 'Loja Norte', fuso: SP };

const visita = (o: Partial<VisitaParaAvisar> = {}): VisitaParaAvisar => ({
  ...daLoja, id: ID, orgao: 'vigilancia', comecouEm: as('14:05'), comecouPor: 'Paulo Reis', saiuEm: null, correcoes: 0, jaAvisada: false, soOrientou: false, ...o,
});
const espera = (o: Partial<PapelQueEspera> = {}): PapelQueEspera => ({
  ...daLoja, id: ID, mandadoEm: as('10:15'), mandadoPor: 'Paulo Reis', mandadoPorNivel: 'gerente', recebido: { dia: HOJE, hora: '09:50' }, ...o,
});
const entregue = (o: Partial<DecisaoQueFalta> = {}): DecisaoQueFalta => ({ ...daLoja, papelId: ID, orgao: 'Vigilância Sanitária', tipo: 'auto', entregueDia: HOJE, ...o });
const marco = (s: Situacao | null) => (s ? s.dados?.marco : null);

describe('o fiscal está na loja', () => {
  it('o aviso diz quem veio, em qual loja, quem avisou e onde abrir', () => {
    expect(situacaoDaVisita(visita(), as('14:06'))).toEqual({
      tenantId: T, unidadeId: NORTE, tipo: 'fiscal_na_loja', chave: `visita:${ID}`,
      titulo: 'O fiscal da Vigilância está na Loja Norte',
      detalhe: 'Paulo avisou às 14:05. Quem está na loja tem na tela o que fazer e o que não fazer.\n\nAbra em Vencimentos › Fiscalização.',
      dados: { marco: 'chegou', visitaId: ID, soPresidente: true },
    });
  });

  it('a hora é a da loja, e quem saiu da equipe continua com o nome que tinha', () => {
    expect(situacaoDaVisita(visita({ fuso: 'America/Manaus' }), as('14:06')).detalhe).toContain('Paulo avisou às 13:05.');
    expect(situacaoDaVisita(visita({ comecouPor: null }), as('14:06')).detalhe).toMatch(/^Alguém da equipe avisou às 14:05\./);
  });

  it('lembra uma vez só, no outro dia a partir das 9h: a saída dele, sozinha, não é outra mensagem', () => {
    const aberta = visita({ comecouEm: as('17:50') });
    const quando: [string, string][] = [['17:51', HOJE], ['23:59', HOJE], ['08:59', '2027-04-09'], ['09:00', '2027-04-09'], ['15:00', '2027-04-12']];
    expect(quando.map(([hora, dia]) => marco(situacaoDaVisita(aberta, as(hora, dia))))).toEqual(['chegou', 'chegou', 'chegou', 'ficou_aberta', 'ficou_aberta']);
    expect(marco(situacaoDaVisita({ ...aberta, saiuEm: as('18:20') }, as('18:21')))).toBe('chegou');
    expect(situacaoDaVisita(aberta, as('09:00', '2027-04-09')).titulo).toBe('Uma visita ficou aberta na Loja Norte: Vigilância Sanitária');
  });

  it('corrigir quem veio é outro aviso, e voltar ao primeiro órgão também: o presidente precisa saber quem está lá', () => {
    expect([0, 1, 2].map((n) => chaveDaVisita(ID, n))).toEqual([`visita:${ID}`, `visita:${ID}:1`, `visita:${ID}:2`]);
    const deAntes = 'É a mesma visita de antes';
    expect(situacaoDaVisita(visita({ orgao: 'procon', correcoes: 1, jaAvisada: true }), as('14:09')).detalhe).toContain(deAntes);
    // Corrigido antes de o primeiro aviso sair: para ele, é a primeira vez que ouve falar da visita.
    expect(situacaoDaVisita(visita({ orgao: 'procon', correcoes: 1 }), as('14:09')).detalhe).not.toContain(deAntes);
  });

  it('a que acabou em orientação antes do aviso é só um aviso: não lembra, nem no outro dia', () => {
    const s = situacaoDaVisita(visita({ soOrientou: true, saiuEm: as('14:06') }), as('09:30', '2027-04-09'));
    expect([s.titulo, s.dados]).toEqual(['O fiscal da Vigilância esteve na Loja Norte', { marco: 'chegou', visitaId: ID, soPresidente: true, acabou: true }]);
  });
});

describe('o papel que a loja mandou e espera na caixa', () => {
  it('diz quem mandou e quando ele chegou à loja; sem o dia, diz que não sabe', () => {
    expect(situacaoDoPapelQueEspera(espera(), as('10:16'))).toEqual({
      tenantId: T, unidadeId: NORTE, tipo: 'papel_do_fiscal', chave: `espera:${ID}`,
      titulo: 'Paulo mandou a você um papel do fiscal, da Loja Norte',
      detalhe:
        'Chegou à loja em quinta, 08/04, às 09:50. O prazo já está correndo, e o Regem só conta os dias depois que você conferir o papel. ' +
        'Abra em Vencimentos › Fiscalização e toque em "Conferir o papel".',
      dados: { marco: 'chegou', mandadoId: ID, soPresidente: true },
    });
    expect(situacaoDoPapelQueEspera(espera({ recebido: null }), as('10:16'))!.detalhe).toMatch(/^Quem mandou não disse o dia em que ele chegou\. O prazo já está correndo/);
  });

  it('lembra uma vez por dia, às 9h, por cinco dias; o que chegou tarde da noite espera pelo menos 12 horas', () => {
    const em = (dia: string, hora: string, o: Partial<PapelQueEspera> = {}) => marco(situacaoDoPapelQueEspera(espera(o), as(hora, dia)));
    const dias = Array.from({ length: 8 }, (_, i) => em(somarDias(HOJE, i), '09:00', { mandadoEm: as('08:00') }));
    expect(dias).toEqual(['chegou', 'dia_1', 'dia_2', 'dia_3', 'dia_4', 'dia_5', 'dia_5', 'dia_5']);
    expect([em('2027-04-09', '08:59'), em('2027-04-09', '09:00')]).toEqual(['chegou', 'dia_1']);
    const daNoite = { mandadoEm: as('23:30') };
    expect([em('2027-04-09', '09:00', daNoite), em('2027-04-09', '11:30', daNoite)]).toEqual(['chegou', 'dia_1']);
    expect(situacaoDoPapelQueEspera(espera(), as('09:00', '2027-04-10'))!.titulo).toBe('O papel do fiscal, da Loja Norte, ainda espera você');
  });

  it('o que o próprio presidente guardou não avisa na hora, e lembra se ele esquecer', () => {
    const dele = { mandadoPor: 'Sérgio Lima', mandadoPorNivel: 'presidente' };
    expect(situacaoDoPapelQueEspera(espera(dele), as('10:16'))).toBeNull();
    expect(situacaoDoPapelQueEspera(espera(dele), as('08:59', '2027-04-09'))).toBeNull();
    expect(marco(situacaoDoPapelQueEspera(espera(dele), as('09:00', '2027-04-09')))).toBe('dia_1');
  });
});

describe('a decisão que não chegou', () => {
  it('pergunta a cada 30 dias depois da entrega, e o "Já entreguei" refeito é o mesmo aviso', () => {
    const em = (dias: number, hora = '09:00') => situacaoDaDecisao(entregue(), as(hora, somarDias(HOJE, dias)));
    expect([0, 29, 30, 59, 60, 90].map((d) => marco(em(d)))).toEqual([null, null, 'vez_1', 'vez_1', 'vez_2', 'vez_3']);
    expect(marco(em(30, '08:59'))).toBeNull();
    expect(em(60)).toEqual({
      tenantId: T, unidadeId: NORTE, tipo: 'papel_do_fiscal', chave: `decisao:${ID}:${HOJE}`,
      titulo: 'Vigilância Sanitária, Loja Norte: 60 dias sem a decisão',
      detalhe:
        'A defesa foi entregue em quinta, 08/04. A decisão já chegou? Se chegou, abra o papel em Vencimentos › Fiscalização e toque em "Chegou a decisão". Se não, eu pergunto de novo em 30 dias.',
      dados: { marco: 'vez_2', papelId: ID, entregueDia: HOJE, soPresidente: true, semResolvido: true },
    });
    // Entregue noutro dia é outra contagem; o pedido de informação tem resposta, e não defesa.
    expect(situacaoDaDecisao(entregue({ entregueDia: '2027-03-01', tipo: 'informacao' }), as('10:00'))).toMatchObject({
      chave: `decisao:${ID}:2027-03-01`, detalhe: expect.stringMatching(/^A resposta foi entregue em segunda, 01\/03\./),
    });
  });
});

describe('em toda mensagem', () => {
  const manha = as('09:00', '2027-04-10');
  const todas: Situacao[] = [
    situacaoDaVisita(visita(), as('14:06')), situacaoDaVisita(visita({ orgao: 'procon', correcoes: 1, jaAvisada: true }), as('14:06')), situacaoDaVisita(visita(), manha),
    situacaoDaVisita(visita({ saiuEm: as('14:42') }), as('14:43')), situacaoDaVisita(visita({ soOrientou: true }), as('14:06')),
    situacaoDoPapelQueEspera(espera(), as('10:16'))!, situacaoDoPapelQueEspera(espera({ recebido: null }), manha)!, situacaoDaDecisao(entregue(), as('09:00', '2027-05-08'))!,
  ];

  it('o título sozinho faz sentido e não termina em ponto nem em pergunta: fora das 24 horas vai só ele, e o Mister põe o ponto', () => {
    for (const s of todas) {
      expect(s.titulo).toMatch(/[^.?!:]$/);
      expect(textoDoAviso(s)).toMatch(/^(🔎|📄) /u);
      expect(textoDoAviso(s).length).toBeLessThanOrEqual(940);
      expect(`${textoDoAviso(s)}${textoDoLembrete(s)}`).not.toMatch(/[—–]|undefined|null|\.\.|\?\./);
      // Quem lê sabe onde abrir, com o nome que está na tela.
      expect(s.detalhe).toContain('Vencimentos › Fiscalização');
      expect(s.dados).toMatchObject({ soPresidente: true });
    }
  });

  it('nenhuma promete o que é do presidente: responder, entregar, pagar ou assinar', () => {
    for (const s of todas) expect(`${s.titulo} ${s.detalhe}`).not.toMatch(/\b(entreguei|respondi|paguei|assinei|vou (entregar|responder|pagar|assinar)|culpa|errou|infração)\b/i);
  });
});

describe('os dois avisos em Mister › Avisos e relatórios', () => {
  const dos = TIPOS_DE_AVISO.filter((t) => ehAvisoDaFiscalizacao(t.tipo));

  it('ligados, só ao presidente, e nenhum é obrigatório: isso espera o sim do dono, e o do dia seguro do papel também', () => {
    expect(dos.map((t) => t.tipo)).toEqual([...AVISOS_DA_FISCALIZACAO]);
    for (const { tipo, titulo, ...t } of dos) {
      expect(t).toMatchObject({ grupo: 'Documentos e dinheiro', jaFunciona: true, padrao: { ligado: true, destinos: ['presidente'], escalaMin: null, escalaPara: [], parametro: null } });
      expect(ehAvisoObrigatorio(tipo)).toBe(false);
      expect(destinosAceitos(tipo)).toEqual(['presidente']);
      expect(regraQueVale(tipo, { ligado: false })).toMatchObject({ ligado: false });
      // Nem por uma regra gravada à mão a gerência recebe.
      expect(regraQueVale(tipo, { ligado: true, destinos: ['presidente', 'gerente', 'tela'] })).toMatchObject({ ligado: true, destinos: ['presidente'] });
      const salvar = (o: object = {}) => conferirRegras({ regras: [{ tipo, ligado: true, destinos: ['presidente'], escalaMin: null, escalaPara: [], parametro: null, ...o }] });
      const recusa = { erro: `"${titulo}" vai só pelo WhatsApp do presidente, sem "se ninguém resolver": quem responde ao fiscal é ele.` };
      expect(salvar()).toEqual([expect.objectContaining({ tipo })]);
      expect(salvar({ ligado: false, destinos: [] })).not.toHaveProperty('erro');
      expect([salvar({ destinos: ['presidente', 'gerente'] }), salvar({ destinos: ['tela'] }), salvar({ escalaMin: 15, escalaPara: ['gerente'] })]).toEqual([recusa, recusa, recusa]);
    }
    expect(ehDaLei('auto_infracao')).toBe(false);
  });

  it('a área de cada um, e o texto sempre fixo: a IA não escreve sobre a visita nem sobre prazo', () => {
    expect(dos.map((t) => areaDoAviso(t.tipo))).toEqual(['Licenças e vistorias', 'Licenças e vistorias']);
    expect(dos.map((t) => grupoEscritoDoTipo(t.tipo))).toEqual([null, null]);
    for (const t of dos) for (const fase of ['abriu', 'escalou', 'lembrete']) expect(deveEscrever(t.tipo, fase, GRUPOS_DE_AVISO_ESCRITO)).toBe(false);
  });

  it('quem recebe: só o presidente, nem quem tem a mensagem antiga com o botão', () => {
    for (const tipo of AVISOS_DA_FISCALIZACAO) expect(['presidente', 'gerente', 'supervisao', 'execucao', null, undefined].map((n) => fiscalizacaoPodeIrA({ tipo }, n))).toEqual([true, false, false, false, false, false]);
    expect(fiscalizacaoPodeIrA({ tipo: 'impressora' }, 'gerente')).toBe(true);
  });
});

describe('sem resposta, e depois de fechado', () => {
  const da = (s: Situacao | null) => ({ tipo: s!.tipo, dados: s!.dados });
  const [chegou, orientou] = [situacaoDaVisita(visita(), as('14:06')), situacaoDaVisita(visita({ soOrientou: true }), as('14:06'))].map(da);
  const [esperando, decisao] = [situacaoDoPapelQueEspera(espera(), as('10:16')), situacaoDaDecisao(entregue(), as('09:00', '2027-05-08'))].map(da);

  it('o que acontece se ninguém responder: nada some, e o prazo continua', () => {
    expect([chegou, orientou, esperando, decisao].map(semRespostaNaFiscalizacao)).toEqual([
      'a visita continua aberta em Vencimentos › Fiscalização até alguém dizer como ela terminou', 'é só um aviso: ele fecha sozinho',
      'o papel continua esperando você, e o prazo dele corre do mesmo jeito', 'eu pergunto de novo em 30 dias',
    ]);
    expect(semRespostaNaFiscalizacao({ tipo: 'vencimento_dia_seguro' })).toBeNull();
  });

  it('o toque num aviso que já fechou nunca diz "resolvido": a visita que acabou pode ter deixado papel', () => {
    const ditos = [chegou, esperando, decisao].map(fechouNaFiscalizacao);
    expect(ditos).toEqual([
      'Este aviso já fechou: a visita acabou, ou quem veio foi corrigido. Veja em Vencimentos › Fiscalização se ficou papel para responder.',
      'Este papel já saiu da espera. Veja em Vencimentos › Fiscalização.', 'Este papel não espera mais a decisão. Ele está em Vencimentos › Fiscalização.',
    ]);
    for (const d of ditos) expect(d).not.toMatch(/resolvid/i);
  });
});
