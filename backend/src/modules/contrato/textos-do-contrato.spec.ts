import { inflateSync } from 'node:zlib';
import { comecaComExperiencia, experienciaGuardada, experienciaQueVale, prazosDaExperiencia } from './experiencia';
import { DadosParaMontar, montarConteudo, oQueFaltaParaMontar } from './montar-envelope';
import { gerarPdfDoEnvelope } from './pdf-do-envelope';

// OS TEXTOS DA VERSÃO 3 (pedidos do dono de 20/12/2026): o contrato amarrado, o vale-transporte quando necessário, a imagem
// fora do contrato, o regulamento interno junto dele e o aviso de aceite em todo documento (versão 2); e o CLT que começa com a
// experiência de 45 + 45 dias com as datas escritas, o vale em dinheiro só com a convenção, o termo de imagem e voz sem brecha
// e quem tem menos de 18 anos assinando com o responsável legal (versão 3). Função pura, sem banco.

const BASE: DadosParaMontar = {
  tipo: 'admissao',
  vinculo: 'intermitente',
  agora: '2026-12-20T18:00:00.000Z',
  hoje: '2026-12-20',
  dataInicio: '2027-01-04',
  menor18: false,
  jaAdmitidaAntes: false,
  dadosRecebidos: true,
  empregadora: { razaoSocial: 'Burger da Praça Alimentos Ltda', cnpj: '11222333000181', loja: 'Centro', endereco: 'Rua da Praça, 10 — Centro — Campinas/SP' },
  pessoa: {
    nome: 'Carla Souza',
    primeiroNome: 'Carla',
    cpf: '39053344705',
    sexo: 'F',
    telefone: '11987654321',
    endereco: { logradouro: 'Rua das Flores', numero: '120', complemento: null, bairro: 'Jardim', cidade: 'Campinas', uf: 'SP', cep: '13020000' },
  },
  funcao: 'Auxiliar de cozinha',
  horaDiaCentavos: 1250,
  horaNoiteCentavos: 1500,
  salarioMesCentavos: 180000,
  turno: { entrada: '19:00', saida: '03:40', intervaloMin: 60, intervaloPago: false, dias: ['ter', 'qua', 'qui', 'sex', 'sab'] },
  base12x36: { tipo: 'convencao', vigenciaInicio: '2026-06-01' },
  vt: { quer: true, meios: ['ônibus'] },
  periculosidadePct: 0,
  regras: { texto: 'Chegar 10 minutos antes do turno.\n\nUsar a touca e o avental na cozinha.', versao: '2026-12-20' },
  assinante: { nome: 'Rafael Mota', papel: 'presidente' },
  assinanteNaoVale: false,
  termoPedido: true,
};

const montar = (muda: Partial<DadosParaMontar> = {}) => montarConteudo({ ...BASE, ...muda });
const falta = (muda: Partial<DadosParaMontar> = {}) => oQueFaltaParaMontar({ ...BASE, ...muda });
const doc = (c: ReturnType<typeof montar>, codigo: string) => c.conteudo.documentos.find((x) => x.codigo === codigo)!;
const titulos = (c: ReturnType<typeof montar>) => doc(c, 'contrato').clausulas.map((x) => String(x.titulo).replace(/^\d+\. /, ''));
const clausula = (c: ReturnType<typeof montar>, titulo: string) =>
  doc(c, 'contrato').clausulas.find((x) => String(x.titulo).replace(/^\d+\. /, '') === titulo)?.texto ?? null;

/** O texto de cada página do PDF: o conteúdo descomprimido, com as letras que o pdfkit grava em hexadecimal. */
function paginasDoPdf(pdf: Buffer): string[] {
  const paginas: string[] = [];
  const cru = pdf.toString('latin1');
  for (const m of cru.matchAll(/stream\r?\n/g)) {
    if (cru.slice(m.index - 3, m.index) === 'end') continue;
    const inicio = m.index + m[0].length;
    let aberto: string;
    try {
      aberto = inflateSync(pdf.subarray(inicio, cru.indexOf('endstream', inicio))).toString('latin1');
    } catch {
      continue;
    }
    const texto = [...aberto.matchAll(/<([0-9a-f]+)>/g)].map((x) => Buffer.from(x[1], 'hex').toString('latin1')).join('');
    if (texto) paginas.push(texto);
  }
  return paginas;
}

const pdfDe = (e: ReturnType<typeof montar>, modo: 'papel' | 'eletronico' = 'papel') =>
  gerarPdfDoEnvelope({ envelopeId: '0f5c2a52-0000-4000-8000-000000000000', conteudo: e.conteudo, conteudoSha256: 'a'.repeat(64), versaoTexto: e.versaoTexto, modo });

describe('a experiência dos CLT', () => {
  it('45 + 45 dias contando o 1º dia: o 45º é o início + 44 e o 90º, o início + 89 (também na virada do ano e em fevereiro)', () => {
    expect(prazosDaExperiencia('2027-01-04')).toEqual({ inicio: '2027-01-04', fimPrimeiro: '2027-02-17', fimProrrogado: '2027-04-03' });
    expect(prazosDaExperiencia('2026-12-20')).toEqual({ inicio: '2026-12-20', fimPrimeiro: '2027-02-02', fimProrrogado: '2027-03-19' });
    // 2028 é bissexto: o 29/02 conta.
    expect(prazosDaExperiencia('2028-02-01')).toEqual({ inicio: '2028-02-01', fimPrimeiro: '2028-03-16', fimProrrogado: '2028-04-30' });
  });

  it('só o CLT de quem ainda não foi admitido aqui começa com experiência', () => {
    expect(comecaComExperiencia('clt_12x36', false)).toBe(true);
    expect(comecaComExperiencia('clt_5x2', false)).toBe(true);
    expect(comecaComExperiencia('intermitente', false)).toBe(false);
    expect(comecaComExperiencia('clt_5x2', true)).toBe(false);
  });

  it('o que o envelope guarda só vale conferido; o eSocial lê o envelope vivo, e sem a chave (versões 1 e 2) é sem prazo', () => {
    const certa = prazosDaExperiencia('2027-01-04');
    expect(experienciaGuardada(certa)).toEqual(certa);
    expect(experienciaGuardada({ ...certa, fimProrrogado: '2027-04-04' })).toBeNull();
    expect(experienciaGuardada({ inicio: '04/01/2027' })).toBeNull();
    expect(experienciaGuardada(null)).toBeNull();
    // Sem envelope: a regra.
    expect(experienciaQueVale('clt_5x2', false, '2027-01-04', undefined)).toEqual(certa);
    expect(experienciaQueVale('clt_5x2', false, null, undefined)).toBeNull();
    expect(experienciaQueVale('intermitente', false, '2027-01-04', undefined)).toBeNull();
    expect(experienciaQueVale('clt_5x2', true, '2027-01-04', undefined)).toBeNull();
    // Com envelope: o que ele diz, mesmo que a regra dissesse outra coisa.
    expect(experienciaQueVale('clt_5x2', false, '2027-01-04', {})).toBeNull();
    expect(experienciaQueVale('clt_5x2', false, '2027-01-04', { experiencia: null })).toBeNull();
    expect(experienciaQueVale('clt_5x2', false, '2027-02-01', { experiencia: certa })).toEqual(certa);
  });
});

describe('os textos do contrato, versão 3', () => {
  it('todo documento, dos três contratos e do termo, termina com o aviso de aceite no nome de quem assina', () => {
    const envelopes = [
      montar(),
      montar({ vinculo: 'clt_12x36' }),
      montar({ vinculo: 'clt_5x2' }),
      montar({ vt: { quer: false, meios: [] } }),
      montar({ tipo: 'termo_imagem' }),
    ];
    const docs = envelopes.flatMap((e) => e.conteudo.documentos);
    expect(docs).toHaveLength(13);
    for (const d of docs) {
      expect(d.aceite).toMatch(/^Eu, Carla Souza, li est[ea] (contrato|declaração|regulamento|termo) inteir[oa], pude tirar as minhas dúvidas antes de assinar, entendi e concordo com todos os termos\. /);
      expect(d.aceite).toMatch(/recebo uma cópia\.$/);
    }
    expect(envelopes.map((e) => e.versaoTexto)).toEqual([
      'intermitente-v3+vt-v3+regras-v3',
      'clt-12x36-v3+vt-v3+regras-v3',
      'clt-5x2-v3+vt-v3+regras-v3',
      'intermitente-v3+vt-v3+regras-v3',
      'termo-imagem-v3',
    ]);
    // A coluna `versao_texto` aceita até 40 letras (mig 584, ck_contrato_envelope_versao).
    for (const e of envelopes) expect(e.versaoTexto.length).toBeLessThanOrEqual(40);
  });

  it('o intermitente traz as cláusulas numeradas na ordem, sem experiência, com o que a Portaria 671 pede e o que amarra o contrato', () => {
    const c = montar();
    expect(titulos(c)).toEqual([
      'Função e local',
      'Como é este contrato',
      'Valor da hora',
      'Convocação e resposta',
      'Falta ou desmarque',
      'Tempo sem convocação',
      'Ponto, intervalo e hora extra',
      'Pagamento',
      'INSS e FGTS',
      'Férias',
      'Vale-transporte',
      'Descontos',
      'Uniforme e equipamentos',
      'Saúde e segurança',
      'Regulamento interno',
      'Sigilo e imagem dos outros',
      'Dados pessoais',
      'Imagem e voz',
      'Fim do contrato',
      'Outras regras',
      'Assinatura',
    ]);
    expect(doc(c, 'contrato').clausulas.map((x) => parseInt(String(x.titulo), 10))).toEqual(titulos(c).map((_, i) => i + 1));
    expect(c.conteudo.experiencia).toBeNull();
    expect(clausula(c, 'Como é este contrato')).toContain('sem data para acabar e sem período de experiência');
    // Portaria 671/2021, art. 30: as partes com o domicílio, o valor da hora (o da noite maior) e o prazo e o local do pagamento.
    expect(doc(c, 'contrato').abertura).toContain('com domicílio em Rua das Flores, 120');
    expect(clausula(c, 'Valor da hora')).toContain('R$ 12,50 a hora de dia e R$ 15,00 a hora de noite');
    expect(clausula(c, 'Pagamento')).toContain('por Pix na chave do CPF dela');
    expect(clausula(c, 'Convocação e resposta')).toContain('no número (11) 98765-4321');
    expect(clausula(c, 'Convocação e resposta')).toContain('não é falta e não traz punição');
    expect(clausula(c, 'Falta ou desmarque')).toContain('multa de 50%');
    expect(clausula(c, 'Função e local')).toContain('outra loja da empresa na mesma cidade, a que a convocação disser');
    expect(clausula(c, 'Função e local')).toContain('art. 456, parágrafo único');
    // O desconto do dano por culpa só vale escrito (CLT, art. 462, §1º).
    expect(clausula(c, 'Descontos')).toMatch(/com culpa .* pode ser descontado/);
    expect(clausula(c, 'Outras regras')).toContain('as outras continuam valendo (Código Civil, art. 184)');
    expect(clausula(c, 'Fim do contrato')).toContain('ADCT, art. 10, II, "b"');
    expect(clausula(c, 'Assinatura')).toContain('MP 2.200-2/2001, art. 10, §2º');
    // O intermitente nunca sai com a experiência, mesmo com a data de início e sem admissão anterior.
    expect(JSON.stringify(doc(c, 'contrato'))).not.toMatch(/Súmula 188|prorroga/);
  });

  it('o CLT começa com a experiência de 45 dias, as duas datas escritas, a prorrogação uma vez e o fim de cada uma', () => {
    for (const vinculo of ['clt_12x36', 'clt_5x2'] as const) {
      const c = montar({ vinculo });
      expect(c.conteudo.experiencia).toEqual({ inicio: '2027-01-04', fimPrimeiro: '2027-02-17', fimProrrogado: '2027-04-03' });
      // A 12x36 não tem "Domingos" (já na versão 1): a escala dela já diz o descanso.
      expect(titulos(c).slice(0, 5)).toEqual(
        vinculo === 'clt_5x2'
          ? ['Função e local', 'Experiência', 'Jornada', 'Domingos', 'Salário']
          : ['Função e local', 'Experiência', 'Jornada', 'Salário', 'Ponto, noite e hora extra'],
      );
      const exp = clausula(c, 'Experiência')!;
      expect(exp).toContain('experiência de 45 dias, de 04/01/2027 a 17/02/2027');
      expect(exp).toContain('até esse dia');
      expect(exp).toContain('uma única vez, sozinha, por mais 45 dias, até 03/04/2027 (CLT, art. 451; TST, Súmula 188)');
      expect(exp).toContain('passa a ser sem data para acabar');
      const fim = clausula(c, 'Fim do contrato')!;
      expect(fim).toContain('sem aviso prévio');
      expect(fim).toContain('a metade do que seria devido até o fim dele');
      expect(fim).toContain('CLT, arts. 479 e 480');
      expect(fim).toContain('não tem a cláusula de encerrar antes com aviso prévio (CLT, art. 481)');
      expect(fim).toContain('TST, Súmulas 244, III, e 378, III');
      expect(clausula(c, 'Função e local')).toContain('TST, Súmula 29');
      expect(doc(c, 'contrato').resumo).toContain('experiência até 17/02/2027, prorrogável até 03/04/2027');
    }
  });

  it('quem já foi admitido aqui entra no CLT sem experiência, e o contrato diz isso', () => {
    const c = montar({ vinculo: 'clt_5x2', jaAdmitidaAntes: true, dataInicio: null });
    expect(c.conteudo.experiencia).toBeNull();
    expect(titulos(c)[1]).toBe('Como é este contrato');
    expect(clausula(c, 'Como é este contrato')).toContain('sem data para acabar e sem período de experiência');
    expect(clausula(c, 'Fim do contrato')).not.toContain('479');
    expect(doc(c, 'contrato').resumo).toContain('sem experiência');
  });

  it('o CLT com experiência pede o 1º dia de trabalho, que não pode ter passado — com o caminho do botão na tela', () => {
    const semData = falta({ vinculo: 'clt_5x2', dataInicio: null });
    expect(semData).toEqual([
      'O 1º dia de trabalho, de onde conta a experiência: em "Registro no eSocial, com o recibo", toque "Informar a data de início"',
    ]);
    const passou = falta({ vinculo: 'clt_12x36', dataInicio: '2026-12-19' });
    expect(passou).toHaveLength(1);
    expect(passou[0]).toContain('O 1º dia de trabalho (19/12/2026) já passou');
    expect(passou[0]).toContain('"Mudar a matrícula ou a data de início"');
    // Hoje mesmo pode; o intermitente e quem já foi admitido não precisam da data para montar.
    expect(falta({ vinculo: 'clt_5x2', dataInicio: '2026-12-20' })).toEqual([]);
    expect(falta({ vinculo: 'intermitente', dataInicio: null })).toEqual([]);
    expect(falta({ vinculo: 'clt_5x2', dataInicio: null, jaAdmitidaAntes: true })).toEqual([]);
    expect(() => montar({ vinculo: 'clt_5x2', dataInicio: null })).toThrow(/montarConteudo chamado com o que falta/);
  });

  it('o vale-transporte só para quem pede, no cartão; em dinheiro só com a convenção; o desconto de até 6%', () => {
    const quer = montar();
    const vt = doc(quer, 'vt').clausulas.map((x) => `${x.titulo}: ${x.texto}`).join('\n');
    expect(vt).toContain('ida e volta de ônibus');
    expect(vt).toContain('no cartão de transporte; em dinheiro, só se a convenção coletiva da categoria permitir (Decreto 10.854/2021, art. 110)');
    expect(vt).toContain('até 6% do salário básico do período trabalhado');
    expect(vt).toContain('o vale fica suspenso até a informação nova (Decreto 10.854/2021, art. 112, §1º)');
    expect(vt).toContain('art. 112, §3º');
    expect(vt).not.toContain('nunca em dinheiro');
    expect(clausula(quer, 'Vale-transporte')).toContain('dos dias de convocação aceita');
    expect(clausula(quer, 'Vale-transporte')).toContain('em dinheiro, só se a convenção coletiva da categoria permitir');
    const clt = montar({ vinculo: 'clt_5x2' });
    expect(clausula(clt, 'Vale-transporte')).toContain('dos dias de trabalho');
    const nao = montar({ vt: { quer: false, meios: [] } });
    const textoNao = JSON.stringify(doc(nao, 'vt'));
    expect(textoNao).toContain('A loja ofereceu o vale-transporte');
    expect(textoNao).not.toContain('6%');
    expect(clausula(nao, 'Vale-transporte')).toContain('não precisa do vale agora');
    // Sem resposta gravada, nunca "pediu".
    expect(clausula(montar({ vt: { quer: null, meios: [] } }), 'Vale-transporte')).toContain('não precisa do vale agora');
  });

  it('o regulamento vai junto, não dentro: o contrato cita a versão só quando ele está no envelope', () => {
    const com = montar();
    expect(clausula(com, 'Regulamento interno')).toContain('versão de 20/12/2026');
    const reg = doc(com, 'regras');
    expect(reg.titulo).toBe('Regulamento interno da loja');
    expect(reg.versao).toBe('regras-v3');
    expect(reg.clausulas.map((x) => x.texto).slice(0, 2)).toEqual(['Chegar 10 minutos antes do turno.', 'Usar a touca e o avental na cozinha.']);
    expect(reg.clausulas.at(-1)!.texto).toContain('Recusar uma convocação nunca é falta');
    expect(doc(montar({ vinculo: 'clt_5x2' }), 'regras').clausulas.at(-1)!.texto).not.toContain('convocação');
    for (const regras of [null, { texto: '   ', versao: '2026-12-20' }]) {
      const sem = montar({ regras });
      expect(doc(sem, 'regras')).toBeUndefined();
      expect(titulos(sem)).not.toContain('Regulamento interno');
      expect(sem.versaoTexto).toBe('intermitente-v3+vt-v3');
    }
  });

  it('o regulamento colado do Word (uma linha por artigo, sem linha em branco) vira um parágrafo por artigo, e nada é cortado', () => {
    const paragrafos = (texto: string) => doc(montar({ regras: { texto, versao: '2026-12-20' } }), 'regras').clausulas.slice(0, -1).map((x) => x.texto);
    expect(paragrafos('CAPÍTULO I\r\nArt. 1º - Chegar na hora.\r\nArt. 2º - Usar a touca. \r\n')).toEqual(['CAPÍTULO I', 'Art. 1º - Chegar na hora.', 'Art. 2º - Usar a touca.']);
    // Com linha em branco, ela é que separa: a quebra simples continua dentro do parágrafo.
    expect(paragrafos('É proibido:\n- fumar;\n- gritar.\n\nUsar a touca.')).toEqual(['É proibido:\n- fumar;\n- gritar.', 'Usar a touca.']);
    const longo = Array.from({ length: 320 }, (_, i) => `Art. ${i + 1} - Regra.`);
    expect(paragrafos(longo.join('\n'))).toEqual(longo);
  });

  it('a imagem fica fora do contrato; o termo à parte fecha as brechas: inteligência artificial, edição e o uso depois da saída', () => {
    for (const vinculo of ['intermitente', 'clt_12x36', 'clt_5x2'] as const) {
      expect(clausula(montar({ vinculo }), 'Imagem e voz')).toContain('não autoriza o uso da imagem nem da voz em propaganda');
    }
    const termo = montar({ tipo: 'termo_imagem' }).conteudo.documentos[0];
    expect(termo.abertura).toContain('Burger da Praça Alimentos Ltda, CNPJ 11.222.333/0001-81');
    expect(termo.abertura).toContain('XXVIII, "a"');
    expect(termo.clausulas.map((x) => x.titulo)).toEqual([
      '1. Para quê',
      '2. O que a loja não faz',
      '3. Onde',
      '4. Voluntário e sem pagamento',
      '5. Prazo e desistência',
      '6. Dados pessoais',
    ]);
    const texto = termo.clausulas.map((x) => x.texto).join(' ');
    expect(texto).toContain('atinja a honra');
    expect(texto).toContain('para mudar o sentido');
    expect(texto).toContain('com inteligência artificial ou de qualquer outro jeito, imagem, vídeo ou voz que imite Carla');
    expect(texto).toContain('Não vende nem cede a imagem ou a voz a outra empresa');
    expect(texto).toContain('nas páginas da loja nos aplicativos de entrega');
    expect(texto).toContain('Vale por 12 meses a partir da assinatura e acaba antes se o contrato de trabalho terminar');
    expect(texto).toContain('em até 15 dias úteis, tira das páginas e perfis dela o que publicou e para os anúncios pagos');
    expect(texto).toContain('Ficam só os impressos já distribuídos e o arquivo interno da loja, que não volta a ser publicado');
    expect(texto).not.toContain('registros históricos');
    // Sem o CNPJ (o termo não o exige), a frase não fica com a vírgula solta.
    const semCnpj = montar({ tipo: 'termo_imagem', empregadora: { ...BASE.empregadora, cnpj: null } }).conteudo.documentos[0];
    expect(semCnpj.abertura).toContain('autoriza a Burger da Praça Alimentos Ltda, a usar');
  });

  it('quem tem menos de 18 anos assina com o responsável legal: a cláusula, o aceite, a linha da assinatura; e não assina o termo', () => {
    for (const vinculo of ['intermitente', 'clt_12x36', 'clt_5x2'] as const) {
      const c = montar({ vinculo, menor18: true });
      expect(clausula(c, 'Menor de 18 anos')).toContain('assina com a assistência do responsável legal');
      expect(clausula(c, 'Menor de 18 anos')).toContain('das 22h às 5h');
      expect(clausula(c, 'Menor de 18 anos')).toContain('(CLT, art. 439)');
      expect(clausula(c, 'Assinatura')).toContain('no papel');
      expect(clausula(c, 'Assinatura')).not.toContain('assinatura eletrônica');
      expect(c.conteudo.assinaturas).toEqual({
        pessoa: 'Carla Souza',
        loja: 'Rafael Mota, pela Burger da Praça Alimentos Ltda',
        responsavel: 'Responsável legal de Carla Souza (nome e CPF)',
      });
      for (const d of c.conteudo.documentos) expect(d.aceite).toContain('Eu, responsável legal de Carla Souza, também li tudo');
      // Quem tem 18 ou mais: nada disso.
      const adulto = montar({ vinculo });
      expect(titulos(adulto)).not.toContain('Menor de 18 anos');
      expect(adulto.conteudo.assinaturas.responsavel).toBeUndefined();
      for (const d of adulto.conteudo.documentos) expect(d.aceite).not.toContain('responsável legal');
    }
    const termo = falta({ tipo: 'termo_imagem', menor18: true });
    expect(termo).toHaveLength(1);
    expect(termo[0]).toContain('Quem tem menos de 18 anos não assina o termo de imagem e voz pelo Regem');
  });

  it('a periculosidade só para o entregador de moto, nos três contratos', () => {
    for (const vinculo of ['intermitente', 'clt_12x36', 'clt_5x2'] as const) {
      expect(titulos(montar({ vinculo }))).not.toContain('Periculosidade');
      const moto = montar({ vinculo, funcao: 'Entregador', periculosidadePct: 30 });
      expect(clausula(moto, 'Periculosidade')).toContain('mais 30% sobre o valor das horas (CLT, art. 193, §§1º e 4º)');
    }
  });

  it('o CLT guarda a jornada, os domingos e o salário da versão 1 e ganha o resto', () => {
    const c = montar({ vinculo: 'clt_5x2' });
    expect(clausula(c, 'Jornada')).toContain('das 19:00 às 03:40, com intervalo de 60 min');
    expect(clausula(c, 'Ponto, noite e hora extra')).toContain('adicional de 20%');
    expect(clausula(c, 'Função e local')).toContain('não é transferência (CLT, art. 469)');
    const d = montar({ vinculo: 'clt_12x36' });
    expect(clausula(d, 'Jornada')).toContain('a convenção coletiva de trabalho vigente desde 01/06/2026');
    // Nada do intermitente no CLT.
    expect(JSON.stringify(doc(c, 'contrato'))).not.toMatch(/convoca/);
  });

  it('o gênero não informado sai neutro, sem "undefined", espaço dobrado nem "por a empregada" em documento nenhum', () => {
    for (const sexo of ['F', 'M', null] as const) {
      for (const tipo of ['admissao', 'termo_imagem'] as const) {
        for (const vinculo of ['intermitente', 'clt_12x36', 'clt_5x2'] as const) {
          for (const menor18 of tipo === 'admissao' ? [false, true] : [false]) {
            for (const jaAdmitidaAntes of [false, true]) {
              const e = montar({ tipo, vinculo, menor18, jaAdmitidaAntes, periculosidadePct: 30, pessoa: { ...BASE.pessoa, sexo } });
              const t = JSON.stringify(e.conteudo.documentos);
              expect(t).not.toMatch(/undefined|null,null|NaN| {2}|\.\.|\( /);
              expect(t).not.toMatch(/\b(por|de|em|a) [ao] (empregad|pessoa empregada)/);
            }
          }
        }
      }
    }
  });

  it('a assinatura nunca fica em folha solta: a última cláusula vai na mesma página, seja qual for o tamanho do regulamento', async () => {
    for (const menor18 of [false, true]) {
      let trocasDePagina = 0;
      let antes = 0;
      for (let artigos = 12; artigos <= 60; artigos++) {
        const texto = Array.from({ length: artigos }, (_, i) => `Art. ${i + 1} - Uma regra da loja, escrita aqui só para encher a linha do papel.`).join('\n');
        const e = montar({ vinculo: 'clt_12x36', menor18, regras: { texto, versao: '2026-12-20' } });
        const fecho = paginasDoPdf(await pdfDe(e)).filter((p) => p.includes('Declaração de leitura e aceite'));
        expect(fecho).toHaveLength(3);
        expect(fecho[0]).toContain('Assinatura. ');
        expect(fecho[1]).toContain('Compromisso. ');
        expect(fecho[2]).toContain('Como este regulamento vale. ');
        for (const p of fecho) {
          expect(p).toContain('Rafael Mota, pela Burger da Praça');
          if (menor18) expect(p).toContain('Responsável legal de Carla Souza (nome e CPF)');
          else expect(p).not.toContain('Responsável legal');
        }
        const paginas = paginasDoPdf(await pdfDe(e)).length;
        if (antes && paginas !== antes) trocasDePagina++;
        antes = paginas;
      }
      // A faixa de tamanhos passa mesmo por viradas de página (senão o teste não provaria nada).
      expect(trocasDePagina).toBeGreaterThan(0);
    }
  });

  it('o PDF sai nos dois jeitos, com o aviso e as assinaturas na mesma página', async () => {
    for (const vinculo of ['intermitente', 'clt_12x36'] as const) {
      for (const modo of ['papel', 'eletronico'] as const) {
        const e = montar({ vinculo });
        const pdf = await pdfDe(e, modo);
        expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
        // O contrato em até 4 páginas, o vale e o regulamento em 1 cada.
        const paginas = pdf.toString('latin1').match(/\/Type \/Page\b/g)!.length;
        expect(paginas).toBeGreaterThanOrEqual(3);
        expect(paginas).toBeLessThanOrEqual(6);
      }
    }
  });
});
