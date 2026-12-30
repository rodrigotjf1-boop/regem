import { somarDias } from '../../common/data';
import {
  ausencias, contaDaPessoa, contarSituacoes, desteContrato, exameAntes, exameDeSaida, mesesDoExame, oQueFalta, ordemDaLista, precisaDoExameAntes, ultimoExame, valeAte,
  type OQueVale, type PessoaDaSaude,
} from './contas-da-saude';
import { doDesenho, EQUIPE_DO_DESENHO, exame, HOJE_DO_DESENHO, kit, peca, treino, V_DO_DESENHO, type PessoaDoDesenho } from './equipe-do-desenho.teste-spec';
import {
  deOndeVemOPrazo, faixaDaEquipe, fraseDaFalta, fraseDaSituacao, oQuePedeVoce, seloDaPessoa, seloDoGrupo, textoDosTreinos, textoDoEquipamento, topoDaGaveta, type PessoaNaTela,
} from './frases-da-saude';
import { AVISOS, DE_FABRICA, EXAME, FONTE_DO_NUMERO, FONTES, GRUPOS, REGRAS } from './regras-da-saude';

const HOJE = HOJE_DO_DESENHO;
const V = V_DO_DESENHO;
const com = (ajuste: Partial<OQueVale['ajuste']>): OQueVale => ({ ...V, ajuste: { ...V.ajuste, ...ajuste } });
const emDia = (hoje: string): OQueVale => ({ ...V, hoje });
/** Alguém da cozinha com tudo certo: cada teste muda só o que é dele. */
const alguem = (muda: Partial<PessoaDaSaude> = {}): PessoaDaSaude => ({
  id: 'x', nome: 'Rui', funcao: 'Cozinheiro', grupo: 'cozinha', exames: [exame('2026-11-10', { grupo: 'cozinha' })], afastamentos: [], mudanca: null,
  treinos: [treino('extintor', '2026-11-11')], pecas: kit('cozinha', '2026-11-11'), ...muda,
});
const naTela = (lista: readonly PessoaDoDesenho[], v = V): PessoaNaTela[] =>
  lista
    .map((p) => ({ p, nome: p.nome, id: p.id, conta: contaDaPessoa(p, v), loja: { id: p.loja, hoje: v.hoje } }))
    .sort(ordemDaLista);
const daLoja = (loja: string) => EQUIPE_DO_DESENHO.filter((p) => p.loja === loja);

describe('as 16 pessoas do desenho', () => {
  // O que o próprio script do protótipo dá: pessoa, situação, até quando vale, a frase, os treinos, o equipamento e a data que ordena.
  const DO_PROTOTIPO: ReadonlyArray<[id: string, situacao: string, valeAte: string, frase: string, treinos: string, equipamento: string, proxima: string]> = [
    ['caique', 'antes', '2027-10-02', 'Antes de voltar, quinta, 25/02', 'Extintor', 'Confirmou os 3', '2027-02-25'],
    ['igor', 'antes', '2028-07-01', 'Antes de mudar, segunda, 01/03', 'Extintor', 'Confirmou', '2027-03-01'],
    ['dora', 'vence', '2027-03-10', 'Exame: faltam 15 dias', 'Extintor', 'Confirmou os 3', '2027-03-10'],
    ['nilo', 'vence', '2027-03-10', 'Exame: faltam 15 dias', 'Extintor', 'Confirmou os 3', '2027-03-10'],
    ['rafael', 'vence', '2027-08-19', 'Treino do moedor: faltam 23 dias', 'Extintor e moedor', 'Confirmou os 4', '2027-03-18'],
    ['ana', 'falta', '2027-08-19', 'Trocar: luva de aço', 'Extintor e moedor', 'Trocar 1 de 4', '2027-08-19'],
    ['teo', 'falta', '2027-08-19', 'Usou o moedor sem o treino', 'Extintor', 'Confirmou os 3', '2027-08-19'],
    ['luana', 'falta', '2028-01-21', 'Falta o treino do extintor e mais 1', 'Falta o extintor', 'Confirmou 2 de 3', '2028-01-21'],
    ['carla', 'ok', '2027-06-04', '', 'Extintor', 'Confirmou', '2027-06-04'],
    ['paulo', 'ok', '2027-08-05', '', 'Extintor', 'Confirmou os 3', '2027-08-05'],
    ['marina', 'ok', '2027-08-19', '', 'Extintor', 'Confirmou os 3', '2027-08-19'],
    ['diego', 'ok', '2027-09-14', '', 'Extintor', 'Confirmou os 3', '2027-09-14'],
    ['sofia', 'ok', '2027-10-02', '', 'Extintor', 'Confirmou os 4', '2027-10-02'],
    ['bia', 'ok', '2027-11-03', '', 'Extintor', 'Confirmou os 3', '2027-11-03'],
    ['fabio', 'ok', '2027-11-20', '', 'Extintor', 'Confirmou', '2027-11-20'],
    ['bruna', 'ok', '2028-01-28', '', 'Extintor', 'Confirmou os 3', '2028-01-28'],
  ];

  it('a mesma situação, a mesma data, as mesmas frases e a mesma ordem', () => {
    const lista = naTela([...EQUIPE_DO_DESENHO].reverse());
    const dadas = lista.map((x) => {
      const p = doDesenho(x.p.id);
      return [p.id, x.conta.situacao, x.conta.exame!.valeAte, fraseDaSituacao(x.conta, HOJE), textoDosTreinos(p, V), textoDoEquipamento(p, V), x.conta.proxima];
    });
    expect(dadas).toEqual(DO_PROTOTIPO);
  });

  it('as mesmas contagens, nas duas lojas e em cada uma', () => {
    expect(contarSituacoes(naTela(EQUIPE_DO_DESENHO))).toEqual({ todos: 16, antes: 2, vence: 3, falta: 3, ok: 8 });
    expect(contarSituacoes(naTela(daLoja('centro')))).toEqual({ todos: 8, antes: 0, vence: 3, falta: 2, ok: 3 });
    expect(contarSituacoes(naTela(daLoja('norte')))).toEqual({ todos: 8, antes: 2, vence: 0, falta: 1, ok: 5 });
  });

  it('a faixa do alto e "O que pede você"', () => {
    const todas = naTela(EQUIPE_DO_DESENHO);
    expect(faixaDaEquipe(todas, V.ajuste)).toEqual({
      tom: 'crit', titulo: '2 pessoas precisam do exame antes', texto: 'Caíque volta em 25/02. Igor muda para a chapa em 01/03.',
    });
    expect(faixaDaEquipe(naTela(daLoja('centro')), V.ajuste)).toEqual({ tom: 'warn', titulo: '2 exames vencem em 15 dias', texto: 'Dora e Nilo, na quarta, 10/03.' });
    expect(oQuePedeVoce(todas, [], []).map((x) => [x.titulo, x.texto, x.fazer, x.pessoas])).toEqual([
      ['Caíque volta na quinta, 25/02', 'O exame é antes. Sem ele, não ponha na escala', 'ver', ['caique']],
      ['Igor muda para a chapa na segunda, 01/03', 'O exame é antes. Sem ele, não ponha na escala', 'ver', ['igor']],
      ['Exame de Dora e Nilo', 'Vencem na quarta, 10/03', 'marcar', ['dora', 'nilo']],
      ['Téo usou o moedor sem o treino', 'Foi no domingo, 21/02', 'ver', ['teo']],
    ]);
  });

  it('o alto da gaveta de cada situação', () => {
    const topo = (id: string) => topoDaGaveta(contaDaPessoa(doDesenho(id), V), HOJE);
    expect(topo('caique')).toEqual({ tom: 'crit', titulo: 'Exame antes de voltar, na quinta, 25/02', texto: 'Foram 35 dias fora. Sem o exame, não ponha na escala.' });
    expect(topo('igor')).toEqual({ tom: 'crit', titulo: 'Exame antes de mudar, na segunda, 01/03', texto: 'O risco da função nova é outro. Sem o exame, não ponha na escala.' });
    expect(topo('nilo')).toEqual({ tom: 'warn', titulo: 'O exame vence na quarta, 10/03', texto: 'Faltam 15 dias.' });
    expect(topo('rafael')).toEqual({ tom: 'warn', titulo: 'O treino do moedor vence na quinta, 18/03', texto: 'Faltam 23 dias.' });
    expect(topo('luana')).toEqual({ tom: 'warn', titulo: '2 coisas faltam', texto: 'Falta o treino do extintor. Falta confirmar: bota antiderrapante.' });
    expect(topo('bia')).toEqual({ tom: 'ok', titulo: 'Em dia', texto: 'O próximo exame é na quarta, 03/11.' });
  });

  it('o que cada grupo pede é o do desenho', () => {
    expect(GRUPOS.map((g) => [DE_FABRICA[g].nome, seloDoGrupo(DE_FABRICA[g].meses), DE_FABRICA[g].equipamento.join(', ')])).toEqual([
      ['Cozinha e chapa', 'Exame todo ano', 'Luva térmica, Avental, Bota antiderrapante'],
      ['Limpeza', 'Exame todo ano', 'Luva de borracha, Óculos, Bota antiderrapante'],
      ['Entregador de moto', 'Exame todo ano', 'Capacete, Jaqueta com proteção, Bota'],
      ['Caixa e salão', 'Exame a cada 2 anos', 'Sapato antiderrapante'],
    ]);
    expect(deOndeVemOPrazo({ ...DE_FABRICA.cozinha, origem: 'programa' }, V.ajuste)).toBe('Pelo programa de riscos, para cozinha e chapa');
    expect(deOndeVemOPrazo(DE_FABRICA.limpeza, V.ajuste)).toBe('Pelo caminho mais seguro, sem o programa de riscos, para limpeza');
    expect(deOndeVemOPrazo(DE_FABRICA.salao, com({ exames: 'anual' }).ajuste)).toBe('Pelo ajuste da empresa: todo ano para todos');
  });
});

describe('até quando vale', () => {
  const vale = (dia: string, meses: number): string | null =>
    valeAte(alguem({ exames: [exame(dia, { grupo: 'cozinha' })] }), { ...V, pede: { ...V.pede, cozinha: { ...DE_FABRICA.cozinha, meses } } });

  it('o dia que o mês não tem vira o último dele, também no ano bissexto', () => {
    expect(vale('2026-08-31', 6)).toBe('2027-02-28');
    expect(vale('2027-08-31', 6)).toBe('2028-02-29');
    expect(vale('2028-02-29', 12)).toBe('2029-02-28');
    expect(vale('2028-02-29', 24)).toBe('2030-02-28');
    expect(vale('2026-12-31', 2)).toBe('2027-02-28');
  });

  it('de dois exames no mesmo dia vale o anotado por último, e a data é a mesma', () => {
    const p = alguem({ exames: [exame('2027-01-10', { ordem: 9, pode: true, grupo: 'cozinha' }), exame('2027-01-10', { ordem: 5, pode: false, grupo: 'cozinha' })] });
    expect(ultimoExame(p)).toMatchObject({ ordem: 9, pode: true });
    expect(valeAte(p, V)).toBe('2028-01-10');
    expect(exameAntes(p, HOJE)).toBeNull();
    const aoContrario = alguem({ exames: [exame('2027-01-10', { ordem: 5, pode: true, grupo: 'cozinha' }), exame('2027-01-10', { ordem: 9, pode: false, grupo: 'cozinha' })] });
    expect(exameAntes(aoContrario, HOJE)).toMatchObject({ porque: 'papel' });
  });

  it('quem mudou de grupo no meio do prazo segue o prazo do grupo novo, depois do exame de mudança', () => {
    const doSalao = alguem({ grupo: 'salao', exames: [exame('2026-06-01', { grupo: 'salao' })] });
    expect(valeAte(doSalao, V)).toBe('2028-06-01');
    // O cadastro já diz cozinha, e ninguém anotou o exame da mudança: 12 meses, e o exame vem antes.
    const semExame = { ...doSalao, grupo: 'cozinha' as const };
    expect(valeAte(semExame, V)).toBe('2027-06-01');
    expect(contaDaPessoa(semExame, V)).toMatchObject({ situacao: 'antes', antes: { porque: 'mudou', dia: null }, proxima: '' });
    expect(fraseDaSituacao(contaDaPessoa(semExame, V), HOJE)).toBe('Já mudou de função, e falta o exame');
    const comExame = { ...semExame, exames: [...semExame.exames, exame('2027-02-20', { tipo: 'mudanca', grupo: 'cozinha' })] };
    expect(valeAte(comExame, V)).toBe('2028-02-20');
    expect(exameAntes(comExame, HOJE)).toBeNull();
  });

  it('"todo ano para todos" encurta o de 2 anos e nunca alarga o de quem o programa manda antes', () => {
    const v = com({ exames: 'anual' });
    expect(mesesDoExame('salao', V)).toBe(24);
    expect(mesesDoExame('salao', v)).toBe(12);
    expect(mesesDoExame('cozinha', { ...v, pede: { ...V.pede, cozinha: { ...DE_FABRICA.cozinha, meses: 6 } } })).toBe(6);
  });

  it('o exame que já passou diz há quantos dias, e o selo não promete que "vence logo"', () => {
    const p = alguem({ exames: [exame('2026-02-20', { grupo: 'cozinha' })] });
    const c = contaDaPessoa(p, V);
    expect(c).toMatchObject({ situacao: 'vence', exameVence: true, exame: { valeAte: '2027-02-20' } });
    expect(fraseDaSituacao(c, HOJE)).toBe('Exame: venceu há 3 dias');
    expect(seloDaPessoa(c, HOJE)).toEqual({ tom: 'crit', texto: 'Venceu' });
    expect(topoDaGaveta(c, HOJE)).toEqual({ tom: 'crit', titulo: 'O exame venceu no sábado, 20/02', texto: 'Venceu há 3 dias.' });
    expect(fraseDaSituacao(contaDaPessoa(alguem({ exames: [exame('2026-02-23', { grupo: 'cozinha' })] }), V), HOJE)).toBe('Exame: vence hoje');
    expect(fraseDaSituacao(contaDaPessoa(alguem({ exames: [exame('2026-02-24', { grupo: 'cozinha' })] }), V), HOJE)).toBe('Exame: vence amanhã');
  });

  it('o ajuste do aviso muda quando a pessoa passa a "Vence logo"', () => {
    const noDia = (dias: number, avisar: keyof typeof AVISOS) =>
      contaDaPessoa(alguem({ exames: [exame(somarDias('2026-02-23', dias), { grupo: 'cozinha' })] }), com({ avisar })).situacao;
    expect([noDia(45, '45_15_3'), noDia(46, '45_15_3')]).toEqual(['vence', 'ok']);
    expect([noDia(30, '30_7'), noDia(31, '30_7')]).toEqual(['vence', 'ok']);
    expect([noDia(15, '15'), noDia(16, '15')]).toEqual(['vence', 'ok']);
  });
});

describe('o exame antes da volta', () => {
  const fora = (primeiroDia: string, dias: number, resto: Partial<PessoaDaSaude> = {}): PessoaDaSaude => alguem({ afastamentos: [{ primeiroDia, dias }], ...resto });

  it('29 dias não pede, 30 pede', () => {
    expect(exameAntes(fora('2027-02-01', 29), HOJE)).toBeNull();
    expect(exameAntes(fora('2027-02-01', 30), HOJE)).toEqual({ porque: 'voltar', dia: '2027-03-03', fora: 30, para: null });
  });

  it('os que emendam somam, e um dia trabalhado no meio separa', () => {
    const emendados = [{ primeiroDia: '2027-02-16', dias: 15 }, { primeiroDia: '2027-02-01', dias: 15 }];
    expect(ausencias(emendados)).toEqual([{ primeiroDia: '2027-02-01', dias: 30 }]);
    expect(exameAntes(alguem({ afastamentos: emendados }), HOJE)).toMatchObject({ dia: '2027-03-03', fora: 30 });
    const separados = [{ primeiroDia: '2027-02-01', dias: 15 }, { primeiroDia: '2027-02-17', dias: 15 }];
    expect(ausencias(separados)).toHaveLength(2);
    expect(exameAntes(alguem({ afastamentos: separados }), HOJE)).toBeNull();
  });

  it('o exame da volta feito na ausência resolve; o de rotina, não', () => {
    const p = (tipo: 'volta' | 'rotina' | null, dia: string) => fora('2027-01-21', 35, { exames: [exame('2026-10-02', { grupo: 'cozinha' }), exame(dia, { tipo, grupo: 'cozinha' })] });
    expect(exameAntes(p('volta', '2027-02-22'), HOJE)).toBeNull();
    expect(exameAntes(p(null, '2027-02-22'), HOJE)).toBeNull();
    expect(exameAntes(p('rotina', '2027-02-22'), HOJE)).toMatchObject({ porque: 'voltar' });
    expect(exameAntes(p('volta', '2027-01-20'), HOJE)).toMatchObject({ porque: 'voltar' });
  });

  it('quem voltou sem o exame continua no alto da lista até o próximo, de qualquer tipo', () => {
    const p = fora('2026-12-01', 40);
    const c = contaDaPessoa(p, V);
    expect(c).toMatchObject({ situacao: 'antes', antes: { porque: 'voltar', dia: '2027-01-10' }, proxima: '2027-01-10' });
    expect(fraseDaSituacao(c, HOJE)).toBe('Voltou no domingo, 10/01, e falta o exame');
    expect(topoDaGaveta(c, HOJE)).toEqual({ tom: 'crit', titulo: 'Voltou no domingo, 10/01, e falta o exame', texto: 'Foram 40 dias fora. O exame era antes.' });
    expect(exameAntes({ ...p, exames: [exame('2027-01-15', { grupo: 'cozinha' })] }, HOJE)).toBeNull();
  });

  it('a ausência que ainda não começou não pede nada na lista', () => {
    expect(exameAntes(fora('2027-03-10', 60), HOJE)).toBeNull();
    expect(exameAntes(fora('2027-02-23', 60), HOJE)).toMatchObject({ porque: 'voltar', dia: '2027-04-24' });
  });
});

describe('o exame antes da mudança de função', () => {
  const igor = doDesenho('igor');

  it('o exame da função nova resolve, e o prazo da de hoje não muda até o dia', () => {
    const feito = { ...igor, exames: [...igor.exames, exame('2027-02-22', { tipo: 'mudanca', grupo: 'cozinha' })] };
    expect(exameAntes(feito, HOJE)).toBeNull();
    expect(valeAte(feito, V)).toBe('2028-07-01');
    // Virou a página: o cadastro já diz a função nova.
    expect(valeAte({ ...feito, grupo: 'cozinha', mudanca: null }, V)).toBe('2028-02-22');
    expect(exameAntes({ ...feito, grupo: 'cozinha', mudanca: null }, '2027-03-02')).toBeNull();
  });

  it('o papel que diz "não pode" para a nova não resolve, nem tira a pessoa da função de hoje', () => {
    const naoPode = { ...igor, exames: [...igor.exames, exame('2027-02-22', { tipo: 'mudanca', grupo: 'cozinha', pode: false })] };
    expect(exameAntes(naoPode, HOJE)).toMatchObject({ porque: 'mudar', dia: '2027-03-01' });
    expect(exameAntes({ ...naoPode, mudanca: null }, HOJE)).toBeNull();
  });

  it('um exame antigo daquela função não serve para voltar a ela', () => {
    const jaFoi = { ...igor, exames: [exame('2025-01-10', { grupo: 'cozinha' }), exame('2026-07-01', { grupo: 'salao' })] };
    expect(exameAntes(jaFoi, HOJE)).toMatchObject({ porque: 'mudar' });
  });

  it('para função do mesmo grupo não pede; para função sem grupo, falta dizer', () => {
    expect(exameAntes({ ...igor, mudanca: { ...igor.mudanca!, grupo: 'salao' } }, HOJE)).toBeNull();
    const semGrupo = { ...igor, mudanca: { ...igor.mudanca!, grupo: null } };
    expect(exameAntes(semGrupo, HOJE)).toBeNull();
    expect(oQueFalta(semGrupo, V).map(fraseDaFalta)).toEqual(['Falta dizer o grupo da função nova']);
  });

  it('passou o dia e o cadastro não mudou: a frase diz que era antes', () => {
    const c = contaDaPessoa(igor, emDia('2027-03-03'));
    expect(fraseDaSituacao(c, '2027-03-03')).toBe('Mudança marcada para segunda, 01/03, e falta o exame');
    expect(oQuePedeVoce(naTela([igor], emDia('2027-03-03')), [], [])[0]).toMatchObject({ titulo: 'A mudança de Igor era na segunda, 01/03', texto: 'O exame era antes. Marque logo' });
  });
});

describe('o que o papel diz', () => {
  it('"não pode trabalhar na função" vai para o alto da lista, sem dizer por quê', () => {
    const c = contaDaPessoa(alguem({ exames: [exame('2027-02-10', { pode: false, grupo: 'cozinha' })] }), V);
    expect(c).toMatchObject({ situacao: 'antes', antes: { porque: 'papel', dia: null }, proxima: '' });
    expect(fraseDaSituacao(c, HOJE)).toBe('O papel diz que não pode trabalhar na função');
  });

  it('quem ninguém disse se pode ou não segue pela data', () => {
    expect(contaDaPessoa(alguem({ exames: [exame('2027-02-10', { pode: null, tipo: null, grupo: 'cozinha' })] }), V).situacao).toBe('ok');
  });

  it('saiu da função em que não podia: o que falta é o exame da nova', () => {
    const p = alguem({ grupo: 'salao', exames: [exame('2027-02-10', { pode: false, grupo: 'cozinha' })] });
    expect(exameAntes(p, HOJE)).toMatchObject({ porque: 'mudou' });
  });
});

describe('a pergunta da Escala: esta pessoa, neste dia, precisa do exame antes?', () => {
  it('na ausência de 30 dias ou mais, só a partir do 30º dia', () => {
    const caique = doDesenho('caique');
    const noDia = (dia: string) => precisaDoExameAntes(caique, dia)?.porque ?? null;
    expect(noDia('2027-01-20')).toBeNull();
    // Voltar com 29 dias fora não pede; com 30, pede, mesmo antes do dia anotado.
    expect(noDia('2027-02-19')).toBeNull();
    expect(noDia('2027-02-20')).toBe('voltar');
    expect(noDia('2027-02-25')).toBe('voltar');
    expect(noDia('2027-06-01')).toBe('voltar');
    const comExame = { ...caique, exames: [...caique.exames, exame('2027-02-24', { tipo: 'volta', grupo: 'cozinha' })] };
    expect(precisaDoExameAntes(comExame, '2027-02-23')).toMatchObject({ porque: 'voltar' });
    expect(precisaDoExameAntes(comExame, '2027-02-25')).toBeNull();
  });

  it('na mudança, só do dia em diante', () => {
    const igor = doDesenho('igor');
    expect(precisaDoExameAntes(igor, '2027-02-28')).toBeNull();
    expect(precisaDoExameAntes(igor, '2027-03-01')).toMatchObject({ porque: 'mudar', dia: '2027-03-01' });
  });

  it('o exame de rotina vencido só avisa, e quem não tem data nenhuma também não é barrado', () => {
    expect(precisaDoExameAntes(doDesenho('nilo'), '2027-05-01')).toBeNull();
    expect(precisaDoExameAntes(alguem({ exames: [] }), '2027-05-01')).toBeNull();
  });
});

describe('o que falta', () => {
  const faltas = (p: PessoaDaSaude, v = V) => oQueFalta(p, v).map(fraseDaFalta);

  it('a função que ninguém ligou a um grupo aparece como "falta dizer o grupo", sem prazo inventado', () => {
    const c = contaDaPessoa(alguem({ grupo: null }), V);
    expect(c).toMatchObject({ situacao: 'falta', exame: { dia: '2026-11-10', valeAte: null }, proxima: '' });
    expect(fraseDaSituacao(c, HOJE)).toBe('Falta dizer o grupo da função');
    expect(faltas(alguem({ grupo: null, funcao: '' }))).toEqual(['Falta a função no cadastro']);
  });

  it('quem não tem nada anotado mostra o que falta, com o equipamento numa coisa só', () => {
    const p = alguem({ exames: [], treinos: [], pecas: [] });
    expect(faltas(p)).toEqual(['Falta a data do exame', 'Falta o treino do extintor', 'Falta entregar: luva térmica, avental e bota antiderrapante']);
    expect(fraseDaSituacao(contaDaPessoa(p, V), HOJE)).toBe('Falta a data do exame e mais 2');
    expect(textoDoEquipamento(p, V)).toBe('Nada entregue');
    expect(textoDoEquipamento(alguem({ pecas: [peca('luva termica', '2026-11-11')] }), V)).toBe('Falta entregar 2 de 3');
  });

  it('a máquina que o grupo pede entra na conta, e o treino que a pessoa não confirmou também', () => {
    const v = { ...V, pede: { ...V.pede, cozinha: { ...DE_FABRICA.cozinha, treinos: ['extintor', 'moedor', 'serra_fita'] as const } } };
    expect(faltas(alguem(), v)).toEqual(['Falta o treino do moedor', 'Falta o treino da serra fita']);
    expect(textoDosTreinos(alguem(), v)).toBe('Falta o moedor e a serra fita');
    expect(faltas(alguem({ treinos: [treino('extintor', '2026-11-11'), treino('moedor', '2027-02-01', false)] }))).toEqual(['Falta confirmar: treino do moedor']);
  });

  it('com o exame e o treino vencendo juntos, a frase e a ordem são as do exame', () => {
    const p = alguem({ exames: [exame('2026-03-20', { grupo: 'cozinha' })], treinos: [treino('extintor', '2026-06-10'), treino('moedor', '2026-03-01')] });
    const c = contaDaPessoa(p, V);
    expect(c).toMatchObject({ situacao: 'vence', proxima: '2027-03-20', treinosVencem: [{ treino: 'moedor', ate: '2027-03-01' }] });
    expect(fraseDaSituacao(c, HOJE)).toBe('Exame: faltam 25 dias');
  });

  it('o prazo da máquina é o do ajuste', () => {
    const p = alguem({ treinos: [treino('extintor', '2020-01-01'), treino('moedor', '2026-02-10')] });
    expect(fraseDaSituacao(contaDaPessoa(p, V), HOJE)).toBe('Treino do moedor: venceu há 13 dias');
    expect(contaDaPessoa(p, com({ maquinas: 'dois_anos' })).situacao).toBe('ok');
    expect(contaDaPessoa(p, com({ maquinas: 'quando_mudar' })).situacao).toBe('ok');
  });
});

describe('quem saiu e quem voltou', () => {
  it('para quem voltou, o exame, o treino e a peça de antes da saída não valem, nem o exame de saída', () => {
    const exames = [exame('2026-05-10'), exame('2026-10-05', { tipo: 'saida' }), exame('2026-11-20', { tipo: 'entrada' })];
    expect(desteContrato(exames, '2026-10-01').map((e) => e.dia)).toEqual(['2026-11-20']);
    expect(desteContrato(exames, null)).toHaveLength(3);
    expect(desteContrato(kit('salao', '2026-05-10'), '2026-10-01')).toEqual([]);
  });

  it('o exame de saída é até 10 dias depois, e dispensado se o último tem menos de 135', () => {
    const saiu = '2027-02-15';
    const ha = (dias: number) => exameDeSaida([exame(somarDias(saiu, -dias))], saiu);
    expect(ha(134)).toEqual({ ate: '2027-02-25', situacao: 'dispensado' });
    expect(ha(135)).toEqual({ ate: '2027-02-25', situacao: 'falta' });
    expect(exameDeSaida([], saiu).situacao).toBe('falta');
    expect(exameDeSaida([exame('2025-01-01'), exame('2027-02-20', { tipo: 'saida' })], saiu).situacao).toBe('feito');
    expect(oQuePedeVoce([], [{ id: 'z', nome: 'Rui', loja: 'centro', ate: '2027-02-25', hoje: HOJE }], [])).toMatchObject([
      { titulo: 'Exame de saída de Rui', texto: 'Até quinta, 25/02', fazer: 'saida', pessoas: ['z'] },
    ]);
  });
});

describe('a tela com datas diferentes', () => {
  const lista = (dias: string[], v = V) =>
    naTela(dias.map((dia, i) => ({ ...alguem({ id: `p${i}`, nome: `P${i}`, exames: [exame(dia, { grupo: 'cozinha' })] }), loja: i % 2 ? ('norte' as const) : ('centro' as const) })), v);

  it('a faixa diz o primeiro quando as datas não são a mesma, e os que passaram primeiro', () => {
    expect(faixaDaEquipe(lista(['2026-03-10', '2026-04-01']), V.ajuste)).toEqual({
      tom: 'warn', titulo: '2 exames vencem nos próximos 45 dias', texto: 'O primeiro é o de P0, na quarta, 10/03.',
    });
    expect(faixaDaEquipe(lista(['2026-02-01', '2026-03-10']), V.ajuste)).toEqual({ tom: 'crit', titulo: '1 exame venceu', texto: 'P0. Mais 1 vence logo.' });
    expect(faixaDaEquipe(lista(['2026-02-24']), V.ajuste)?.titulo).toBe('1 exame vence amanhã');
    expect(faixaDaEquipe(lista(['2026-11-01']), V.ajuste)).toBeNull();
  });

  it('cada loja vai numa mensagem, porque a clínica é uma por loja', () => {
    const pede = oQuePedeVoce(lista(['2026-03-10', '2026-03-12', '2026-03-15']), [], ['Chapeiro', 'Caixa']);
    expect(pede.map((x) => [x.titulo, x.texto, x.loja])).toEqual([
      ['Exame de P0 e P2', 'O primeiro vence na quarta, 10/03', 'centro'],
      ['Exame de P1', 'Vence na sexta, 12/03', 'norte'],
      ['Falta dizer o grupo de 2 funções', 'Chapeiro e Caixa. É ele que diz o exame, os treinos e o equipamento', null],
    ]);
  });

  it('pedido à clínica, o de rotina para de pedir você até o dia passar; o exame antes continua, com o dia pedido', () => {
    const pedido = (x: PessoaNaTela, dia: string): PessoaNaTela => ({ ...x, pedidoPara: dia });
    const [p0, p1] = lista(['2026-03-10', '2026-03-10']);
    expect(oQuePedeVoce([pedido(p0, '2027-03-02'), p1], [], []).map((x) => [x.titulo, x.pessoas])).toEqual([['Exame de P1', ['p1']]]);
    const caique = naTela([doDesenho('caique')])[0];
    expect(oQuePedeVoce([pedido(caique, '2027-02-24')], [], [])).toMatchObject([
      { titulo: 'Caíque volta na quinta, 25/02', texto: 'Pedido à clínica para quarta, 24/02. Sem o exame, não ponha na escala', fazer: 'ver' },
    ]);
  });
});

describe('as regras', () => {
  it('os números são os da norma, e cada um tem a fonte, o item e o dia em que foi lido', () => {
    expect(EXAME).toEqual({ mesesComRisco: 12, mesesSemRisco: 24, diasForaQuePedemOExame: 30, diasParaODeSaida: 10, diasQueDispensamODeSaida: 135 });
    expect(REGRAS.filter((r) => /\d/.test(r.regra)).map((r) => [r.assunto, r.regra, FONTES[r.fonte].nome])).toEqual([
      ['Exame de rotina', 'Todo ano para quem tem risco no programa de riscos. A cada 2 anos para os demais.', 'NR-7, item 7.5.8, II'],
      ['Exame da volta', 'Antes de voltar ao posto, para quem ficou 30 dias ou mais fora.', 'NR-7, item 7.5.9'],
      ['Exame de saída', 'Até 10 dias da saída. Dispensado se o último tem menos de 135 dias.', 'NR-7, item 7.5.11'],
      ['Programa de riscos', 'A lista dos riscos e as ações, com dono e data. Rever a cada 2 anos, quando algo muda e depois de um acidente.', 'NR-1, item 1.5.4.4.6'],
      ['Saúde mental', 'Entra no mesmo programa: excesso de trabalho, humilhação, cliente agressivo. Desde 26/05/2026.', 'NR-1, item 1.5.3.1.4'],
      ['O treino dela', '12 horas. O curso feito há menos de 2 anos ainda vale.', 'NR-5, itens 5.7.3 e 5.7.4'],
      ['Comissão de prevenção', 'Com 51 pessoas no endereço, ela é eleita (CIPA).', 'NR-5, Quadro I'],
      ['Banheiro', 'Um conjunto para cada 20 pessoas, separado por sexo. Até 10, um banheiro com privacidade basta.', 'NR-24, item 24.2.2'],
      ['Câmara fria', '20 minutos de descanso depois de cada 1 hora e 40, que contam como trabalho.', 'CLT, art. 253'],
      ['Entregador de moto registrado', '30% a mais no salário, com laudo.', 'CLT, art. 193, e NR-16, Anexo V'],
      ['Vacina e exame preventivo', 'Avisar das campanhas e dos 3 dias por ano para o exame preventivo, sem desconto.', 'CLT, arts. 169-A e 473, XII'],
      ['Dias parados', 'A loja paga até 15 dias. Do seguinte em diante, é a Previdência.', 'Lei 8.213/1991, art. 60'],
      ['Emprego garantido', '12 meses depois que o auxílio da Previdência pelo acidente acaba.', 'Lei 8.213/1991, art. 118'],
    ]);
    // Cada número da tabela aparece na regra da fonte dele, e nenhuma fonte fica sem regra.
    for (const chave of Object.keys(EXAME) as Array<keyof typeof EXAME>) expect(REGRAS.some((r) => r.fonte === FONTE_DO_NUMERO[chave])).toBe(true);
    expect(new Set(REGRAS.map((r) => r.fonte)).size).toBe(Object.keys(FONTES).length);
    for (const f of Object.values(FONTES)) {
      expect(f.nome).toMatch(/^(NR-\d+, (item|itens|Quadro) |CLT, arts?\. |Lei [\d.]+\/\d{4}, art\. )/);
      expect(f.url).toMatch(/^https:\/\/www\.(gov|planalto\.gov)\.br\//);
      expect(f.lidaEm).toMatch(/^2026-12-\d\d$/);
    }
  });
});
