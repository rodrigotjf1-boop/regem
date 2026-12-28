import type { AuthUser } from '../../../auth/auth-user';
import type { Loja } from '../compras-prontas.comum';
import { FORNECEDORES, HOJE } from '../compras-prontas.teste-spec';
import { IMPEDE } from '../envio/envio.textos';
import { DO_DESENHO, em, ENTREGAS_DO_DESENHO, lancadaAs, LICENCAS_DO_DESENHO, VENDEM_NO_DESENHO, type DoDesenho } from './entregas.bancada.teste-spec';
import type { EntregaLida } from './entregas.leitura';
import { ULTIMAS_PARA_ERRADAS } from './fornecedor';
import { avisoDaTroca, REGRA_DA_LICENCA, semMedida, textoDaLicenca } from './fornecedor.textos';
import type { Diferente, FornecedorLido, RecadoMandado } from './fornecedores.leitura';
import { acoesDoFornecedor, listaNaTela, naGaveta, naLista, olhar, porUrgencia, type DoFornecedor, type ParaAGaveta, type Vista } from './fornecedores.telas';

// O FORNECEDOR NA TELA (CF-13 a CF-15), sem banco: o que se leu dele vira a lista e a gaveta do desenho (`mockups/regem-compras-e-fornecedores.html`), e a
// mesma função decide a situação, os botões e a recusa da porta. A prova com o Postgres está em `fornecedores-pg.spec.ts`. Tudo inventado.

const CENTRO: Loja = { id: 'centro', nome: 'Centro', fuso: 'America/Sao_Paulo', sozinha: false };
const NORTE: Loja = { ...CENTRO, id: 'norte', nome: 'Norte' };
type Pessoa = Pick<AuthUser, 'categoria' | 'permissoes'>;
const pessoa = (categoria: string, criar = false): Pessoa => ({ categoria, permissoes: criar ? { estoque: { ver: true, criar: true } } : {} }) as Pessoa;
const [PRESIDENTE, GERENTE, SUPERVISAO] = [pessoa('presidente'), pessoa('gerente', true), pessoa('supervisao', true)];

const licenca = (validade: string | null, guardada = '2026-11-20T09:00'): NonNullable<FornecedorLido['licenca']> => ({
  id: 'licenca', numero: '3550308-477', validade, fotoRef: 'regem-midia/empresa/licenca.jpg', em: em(guardada).toISOString(), quem: 'Renata',
});
const cadastro = (c: DoDesenho): FornecedorLido => ({
  id: c, nome: FORNECEDORES[c].nome, contato: FORNECEDORES[c].contato, email: `${c}@exemplo.test`, telefone: '(21) 90000-0000', versao: '1.0', entrega: FORNECEDORES[c].entrega,
  entregaDesde: null, alimento: null, criterio: null, fichaVersao: 0, licenca: LICENCAS_DO_DESENHO[c] ? licenca(LICENCAS_DO_DESENHO[c] as string) : null,
  vendeu: ENTREGAS_DO_DESENHO[c].length > 0,
});
const entrega = (c: DoDesenho, dia: string, depois: number, loja = CENTRO): EntregaLida => {
  const hora = lancadaAs(c, depois);
  return { fornecedorId: c, lojaId: loja.id, origem: 'recebimento', documentoId: `${loja.id} ${dia}`, em: em(`${dia}T${hora}`).toISOString(), lancada: { dia, hora }, dia };
};
const diferente = (c: DoDesenho, dia: string, mais: Partial<Diferente> = {}): Diferente => ({
  fornecedorId: c, origem: 'recebimento', documentoId: `centro ${dia}`, motivo: 'parcial', quantidade: 2, soOQueChegou: false, ...mais,
});
const recado = (mais: Partial<RecadoMandado> = {}): RecadoMandado => ({
  fornecedorId: 'x', recado: 'licenca', envioId: 'envio', lojaId: CENTRO.id, situacao: 'mandado', em: em('2027-01-05T10:00').toISOString(), ...mais,
});
/** O que se leu de cada um do desenho; a Serra Azul errou duas vezes. */
const lido = (c: DoDesenho): DoFornecedor => ({
  f: cadastro(c), itens: VENDEM_NO_DESENHO[c].map(([nome, categoria]) => ({ nome, categoria })), entregas: ENTREGAS_DO_DESENHO[c].map(([dia, depois]) => entrega(c, dia, depois)),
  diferentes: c === 'serra' ? [diferente(c, '2027-01-05'), diferente(c, '2027-01-08')] : [], recados: [],
});
const vista = (c: DoDesenho, mais: Partial<Omit<DoFornecedor, 'f'>> & { f?: Partial<FornecedorLido> } = {}, o: { hoje?: string; pedeLicenca?: boolean } = {}): Vista => {
  const d = lido(c);
  return olhar({ ...d, ...mais, f: { ...d.f, ...mais.f } }, { hoje: o.hoje ?? HOJE, pedeLicenca: o.pedeLicenca ?? true });
};
const gaveta = (v: Vista, mais: Partial<ParaAGaveta> = {}) =>
  naGaveta(v, { u: PRESIDENTE, lojas: [CENTRO], hoje: HOJE, uf: 'RJ', diferencas: [], recebe: { recebePor: null, semCanal: [] }, recados: { licenca: null, hora: null }, ...mais });

describe('a lista de fornecedores', () => {
  it('os sete do desenho, na ordem da tela, com a faixa das licenças', () => {
    const embaralhados = [...DO_DESENHO].sort().map((c) => vista(c));
    const { faixa, itens } = listaNaTela(embaralhados, CENTRO.fuso);
    expect(itens.map((i) => [i.nome, i.vende, i.entrega, i.como, `${i.licenca.nome} ${i.licenca.sub}`.trim(), i.selos.map((s) => s.nome).join(' e ')])).toEqual([
      ['Hortifrúti Vale Verde', 'Verdura e fruta', 'segunda, quarta e sexta, às 08:00', 'Atrasou 4 de 6', 'Em dia Até 30/04/2027', 'Costuma atrasar'],
      ['Distribuidora Boa Mesa', 'Bacon e queijo', 'quinta, às 10:00', 'No horário nas últimas 6', 'Vence em 6 dias Em 18/01', 'Licença pede você'],
      ['Bebidas Litoral', 'Cerveja e refrigerante', 'quarta, às 09:00', 'Atrasou 1 de 6', 'Não mandou', 'Licença pede você'],
      ['Laticínios Dois Irmãos', 'Queijo', 'terça e sexta, às 14:00', 'Nunca entregou', 'Não mandou', 'Licença pede você e Novo'],
      ['Frigorífico Serra Azul', 'Carne e frango', 'terça e sexta, às 07:30', 'No horário nas últimas 6', 'Em dia Até 10/09/2027', 'Entrega errado'],
      ['Embalagens Rio Claro', 'Embalagem e descartáveis', 'segunda, às 13:00', 'Atrasou 1 de 6', 'Não precisa Não é alimento', 'Em dia'],
      ['Queijos da Serra', 'Queijo', 'quarta, às 11:00', 'No horário nas últimas 2', 'Em dia Até 30/11/2027', 'Em dia'],
    ]);
    expect(faixa).toEqual({ titulo: '3 licenças pedem você', texto: 'A de Distribuidora Boa Mesa vence em 18/01. Não mandaram: Bebidas Litoral e Laticínios Dois Irmãos.' });
    expect(listaNaTela([], CENTRO.fuso)).toEqual({ faixa: null, itens: [] });
  });

  it('a que vence primeiro vem antes, e o empate sai pelo nome', () => {
    const [cedo, tarde, sem] = [vista('mesa', { f: { licenca: licenca('2027-01-10') } }), vista('queijos', { f: { licenca: licenca('2027-01-20') } }), vista('litoral')];
    expect([sem, tarde, cedo].sort(porUrgencia).map((v) => v.f.nome)).toEqual([cedo, tarde, sem].map((v) => v.f.nome));
    // Quem atrasa e quem também deve a licença: a primeira situação decide o lugar.
    const [comLicenca, semLicenca] = [vista('horti', { f: { nome: 'Zebra', licenca: null } }), vista('horti', { f: { nome: 'Abelha' } })];
    expect([comLicenca, semLicenca].sort(porUrgencia).map((v) => v.f.nome)).toEqual(['Abelha', 'Zebra']);
    expect(comLicenca.situacoes).toEqual(['atrasa', 'licenca']);
  });

  it('com o ajuste "Pedir a licença" desligado, ninguém é cobrado por ela, e a coluna continua dizendo como está', () => {
    const v = vista('litoral', {}, { pedeLicenca: false });
    expect(v.situacoes).toEqual(['ok']);
    expect(naLista(v, null).licenca.nome).toBe('Não mandou');
    expect(listaNaTela([v], null).faixa).toBeNull();
  });

  it('a licença pedida diz quando, até alguém guardar a nova', () => {
    const sub = (mais: Parameters<typeof vista>[1]) => naLista(vista('litoral', mais), CENTRO.fuso).licenca.sub;
    expect(sub({ recados: [recado()] })).toBe('Pedida em 05/01');
    expect(sub({ recados: [recado({ situacao: 'nao_saiu' })] })).toBe('');
    expect(sub({ recados: [recado({ recado: 'hora' })] })).toBe('');
    // A guardada depois do pedido fecha o assunto; a que já existia, não.
    const pedida = (guardada: string) => vista('mesa', { recados: [recado()], f: { licenca: licenca('2027-01-18', guardada) } }).pedidaEm;
    expect(pedida('2027-01-06T09:00')).toBeNull();
    expect(pedida('2026-11-20T09:00')).toBe(em('2027-01-05T10:00').toISOString());
  });

  it('"entrega errado" conta documentos, e só entre as últimas vinte entregas', () => {
    const erradas = (diferentes: Diferente[], entregas?: EntregaLida[]) => vista('serra', { diferentes, ...(entregas ? { entregas } : {}) }).erradas;
    // Três produtos da mesma nota são uma entrega.
    expect(erradas([diferente('serra', '2027-01-08'), diferente('serra', '2027-01-08'), diferente('serra', '2027-01-08', { motivo: 'danificado' })])).toBe(1);
    expect(erradas([diferente('serra', '2027-01-08', { soOQueChegou: true }), diferente('serra', '2027-01-05', { quantidade: null })])).toBe(0);
    // O mesmo número pelo pedido e pela nota avulsa são documentos diferentes.
    expect(erradas([diferente('serra', '2027-01-08', { origem: 'compra' })])).toBe(0);
    const muitas = Array.from({ length: ULTIMAS_PARA_ERRADAS + 1 }, (_, i) => ({ ...entrega('serra', '2027-01-05', i), documentoId: `nota ${i}` }));
    expect(erradas([diferente('serra', '', { documentoId: 'nota 0' }), diferente('serra', '', { documentoId: 'nota 1' })], muitas)).toBe(1);
  });
});

describe('o que cada pessoa pode fazer', () => {
  it('o presidente tudo; o gerente não muda o contato; a supervisão só olha', () => {
    expect(acoesDoFornecedor(vista('litoral'), PRESIDENTE)).toEqual(['pedir_licenca', 'guardar_licenca', 'ficha', 'contato']);
    expect(acoesDoFornecedor(vista('mesa'), PRESIDENTE)).toEqual(['pedir_licenca', 'guardar_licenca', 'tirar_licenca', 'ficha', 'contato']);
    expect(acoesDoFornecedor(vista('horti'), GERENTE)).toEqual(['pedir_hora', 'guardar_licenca', 'tirar_licenca', 'ficha']);
    // O recado sai pelo caminho dos pedidos: quem não cria pedido não o manda.
    expect(acoesDoFornecedor(vista('litoral'), pessoa('gerente'))).toEqual(['guardar_licenca', 'ficha']);
    for (const c of DO_DESENHO) expect(acoesDoFornecedor(vista(c), SUPERVISAO)).toEqual([]);
  });
  it('quem não vende alimento não tem licença para pedir nem guardar; quem está em dia não tem o que pedir', () => {
    expect(acoesDoFornecedor(vista('claro'), PRESIDENTE)).toEqual(['ficha', 'contato']);
    expect(acoesDoFornecedor(vista('queijos'), PRESIDENTE)).toEqual(['guardar_licenca', 'tirar_licenca', 'ficha', 'contato']);
    // A guardada continua lá para tirar, mesmo depois de alguém dizer que não é alimento.
    expect(acoesDoFornecedor(vista('mesa', { f: { alimento: 'nao' } }), PRESIDENTE)).toEqual(['tirar_licenca', 'ficha', 'contato']);
  });
  it('outra hora se pede só a quem costuma atrasar, e com a hora combinada', () => {
    expect(acoesDoFornecedor(vista('litoral'), PRESIDENTE)).not.toContain('pedir_hora');
    expect(acoesDoFornecedor(vista('horti', { f: { entrega: { dias: [1, 3, 5], entregaAs: null, pedeAte: null } } }), PRESIDENTE)).not.toContain('pedir_hora');
  });
});

describe('a gaveta', () => {
  it('a do que costuma atrasar: cada entrega com a hora dela, da mais nova para a mais antiga', () => {
    const g = gaveta(vista('horti'));
    expect(g.topo).toEqual({ tom: 'warn', titulo: 'Atrasou 4 das últimas 6 entregas', texto: 'Em média, 1h40. Só conto o que foi lançado no mesmo dia.' });
    expect(g.entregas.itens.map((e) => `${e.dia} ${e.hora} ${e.selo} ${e.atrasou}`)).toEqual([
      '11/01 Lançada às 09:35 1h35 depois true', '08/01 Lançada às 08:00 No horário false', '06/01 Lançada às 09:25 1h25 depois true',
      '04/01 Lançada às 09:50 1h50 depois true', '30/12 Lançada às 08:00 No horário false', '28/12 Lançada às 09:50 1h50 depois true',
    ]);
    expect(g.entregas.itens.every((e) => e.loja === null)).toBe(true);
    expect(g.entregas.frase).toBe(
      'O combinado é segunda, quarta e sexta, às 08:00. Conto como atraso a partir de 30 minutos. A hora é a de quando a entrega foi lançada aqui, e só conto a lançada no mesmo dia.',
    );
    expect(g.outraHora).toEqual({ combinado: 'segunda, quarta e sexta, às 08:00', proposta: '07:00' });
    expect(g.licencaGuardada).toEqual({ id: 'licenca', numero: '3550308-477', validade: '2027-04-30', vale: '30/04/2027', foto: 'regem-midia/empresa/licenca.jpg', guardou: 'Renata, em 20/11' });
    expect(g.contato).toEqual({ versao: '1.0', nome: 'Marcos', email: 'horti@exemplo.test', telefone: '(21) 90000-0000' });
  });

  it('em todas as lojas, cada entrega diz de qual é', () => {
    const v = vista('horti', { entregas: [entrega('horti', '2027-01-08', 0), entrega('horti', '2027-01-11', 95), entrega('horti', '2027-01-11', 5, NORTE)] });
    expect(gaveta(v, { lojas: [CENTRO, NORTE] }).entregas.itens.map((e) => `${e.dia} ${e.selo} ${e.loja}`)).toEqual(['11/01 No horário Norte', '11/01 1h35 depois Centro', '08/01 No horário Centro']);
  });

  it('sem entrega para medir, a frase diz o que falta', () => {
    const { entrega: combinado } = FORNECEDORES.horti;
    expect(gaveta(vista('irmaos')).entregas).toEqual({ itens: [], frase: 'Ainda não entregou. Combinado: terça e sexta, às 14:00.' });
    expect(semMedida({ entregou: false, entrega: null })).toBe('Ainda não entregou.');
    expect(semMedida({ entregou: true, entrega: null })).toBe('Falta dizer os dias e a hora em que ele entrega, em "Quando entrega".');
    expect(semMedida({ entregou: true, entrega: { dias: [1], entregaAs: null, pedeAte: null } })).toBe('Falta a hora combinada, em "Quando entrega".');
    expect(semMedida({ entregou: true, entrega: combinado })).toBe('Nenhuma entrega lançada no mesmo dia, num dia combinado, nos últimos 180 dias.');
    expect(gaveta(vista('horti', { f: { entregaDesde: em('2027-01-12T06:00').toISOString() } })).entregas.frase).toContain('Nenhuma entrega lançada no mesmo dia');
  });

  it('a licença sem prazo escrito, a regra do estado e quem não vende alimento', () => {
    const semPrazo = gaveta(vista('mesa', { f: { licenca: { ...licenca(null), quem: null } } }));
    expect(semPrazo.licencaGuardada).toMatchObject({ validade: null, vale: 'Sem prazo escrito', guardou: 'Em 20/11' });
    expect(semPrazo.topo.titulo).toBe('Em dia');
    expect(gaveta(vista('claro'))).toMatchObject({ regraDaLicenca: null, alimento: { vende: false, disse: false } });
    expect(gaveta(vista('claro', { f: { alimento: 'sim' } })).alimento).toEqual({ vende: true, disse: true });
    // A de São Paulo tem data para começar.
    expect(gaveta(vista('mesa'), { uf: 'SP' }).regraDaLicenca).toBe(REGRA_DA_LICENCA('SP', HOJE));
    expect(REGRA_DA_LICENCA('SP', '2027-01-31')).toContain('passa a ser regra em 01/02/2027');
    expect(REGRA_DA_LICENCA('SP', '2027-02-01')).toContain('é regra desde 01/02/2027');
    for (const uf of ['RJ', null]) expect(REGRA_DA_LICENCA(uf, HOJE)).toMatch(/^Conferir a licença de quem vende o alimento é um bom critério de escolha/);
  });

  it('quem nunca vendeu avisa do PIN no primeiro pedido', () => {
    expect(gaveta(vista('irmaos')).topo).toEqual({ tom: 'gold', titulo: 'Falta a licença sanitária', texto: 'Nunca vendeu para você. O primeiro pedido pede o PIN.' });
    expect(gaveta(vista('litoral')).topo.texto).toBe('Avisa, e não trava a compra.');
  });
});

describe('os textos do contato e da licença', () => {
  it('a troca do contato diz no que deu o aviso ao antigo, e sempre diz que a troca valeu', () => {
    expect(avisoDaTroca('mandado')).toEqual({ saiu: true, texto: 'Contato mudado. O antigo foi avisado.' });
    expect(avisoDaTroca('nao_sei')).toEqual({ saiu: false, texto: 'Contato mudado. Não deu para saber se o aviso chegou ao antigo: ligue para ele.' });
    expect(avisoDaTroca('nao_saiu').texto).toBe('Contato mudado. O aviso ao antigo não saiu. Ligue para ele.');
    expect(avisoDaTroca(['sem_email', 'sem_aceite']).texto).toBe(
      'Contato mudado. O aviso ao antigo não saiu: ele não tinha e-mail no cadastro, e ele não tinha aceitado receber pelo WhatsApp da loja. Ligue para ele.',
    );
    // Dois impedimentos com a mesma explicação se dizem uma vez.
    expect(avisoDaTroca(['sem_modelo', 'modelo_em_analise']).texto.match(/Meta/g)).toHaveLength(1);
    for (const impede of Object.keys(IMPEDE) as (keyof typeof IMPEDE)[]) expect([impede, avisoDaTroca([impede]).texto]).toEqual([impede, expect.not.stringMatching(/undefined|—/)]);
  });
  it('a licença vencida se pede dizendo que venceu', () => {
    const q = { empresa: 'Burger da Praça', loja: 'Centro', contato: 'Sônia' };
    expect(textoDaLicenca(q, { venceEm: '2027-01-10', venceu: true })).toContain('A sua que temos venceu em 10/01/2027. Pode mandar uma foto da nova, com a validade?');
  });
});
