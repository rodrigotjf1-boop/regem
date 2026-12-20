import { inflateSync } from 'node:zlib';
import { DadosParaMontar, montarConteudo } from './montar-envelope';
import { gerarPdfDoEnvelope } from './pdf-do-envelope';

// OS TEXTOS DA VERSÃO 2 (pedido do dono de 20/12/2026): o contrato amarrado, o vale-transporte quando necessário, a imagem fora
// do contrato, o regulamento interno junto dele e o aviso de aceite em todo documento. Função pura, sem banco.

const BASE: DadosParaMontar = {
  tipo: 'admissao',
  vinculo: 'intermitente',
  agora: '2026-12-20T18:00:00.000Z',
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

describe('os textos do contrato, versão 2', () => {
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
      'intermitente-v2+vt-v2+regras-v2',
      'clt-12x36-v2+vt-v2+regras-v2',
      'clt-5x2-v2+vt-v2+regras-v2',
      'intermitente-v2+vt-v2+regras-v2',
      'termo-imagem-v2',
    ]);
    // A coluna `versao_texto` aceita até 40 letras (mig 584, ck_contrato_envelope_versao).
    for (const e of envelopes) expect(e.versaoTexto.length).toBeLessThanOrEqual(40);
  });

  it('o intermitente traz as cláusulas numeradas na ordem, com o que a Portaria 671 pede e o que amarra o contrato', () => {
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
      'Regulamento interno',
      'Sigilo',
      'Dados pessoais',
      'Imagem e voz',
      'Fim do contrato',
      'Outras regras',
      'Assinatura',
    ]);
    expect(doc(c, 'contrato').clausulas.map((x) => parseInt(String(x.titulo), 10))).toEqual(titulos(c).map((_, i) => i + 1));
    // Portaria 671/2021, art. 30: as partes com o domicílio, o valor da hora (o da noite maior) e o prazo e o local do pagamento.
    expect(doc(c, 'contrato').abertura).toContain('com domicílio em Rua das Flores, 120');
    expect(clausula(c, 'Valor da hora')).toContain('R$ 12,50 a hora de dia e R$ 15,00 a hora de noite');
    expect(clausula(c, 'Pagamento')).toContain('por Pix na chave do CPF dela');
    expect(clausula(c, 'Convocação e resposta')).toContain('no número (11) 98765-4321');
    expect(clausula(c, 'Convocação e resposta')).toContain('não é falta e não traz punição');
    expect(clausula(c, 'Falta ou desmarque')).toContain('multa de 50%');
    // O desconto do dano por culpa só vale escrito (CLT, art. 462, §1º).
    expect(clausula(c, 'Descontos')).toMatch(/com culpa .* pode ser descontado/);
    expect(clausula(c, 'Assinatura')).toContain('MP 2.200-2/2001, art. 10, §2º');
  });

  it('o vale-transporte só para quem pede: a declaração autoriza o desconto de até 6%; quem não precisa declara que não quer', () => {
    const quer = montar();
    const vt = doc(quer, 'vt').clausulas.map((x) => `${x.titulo}: ${x.texto}`).join('\n');
    expect(vt).toContain('ida e volta de ônibus');
    expect(vt).toContain('nunca em dinheiro');
    expect(vt).toContain('até 6% do salário básico do período trabalhado');
    expect(clausula(quer, 'Vale-transporte')).toContain('dos dias de convocação aceita');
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
    expect(reg.clausulas.map((x) => x.texto).slice(0, 2)).toEqual(['Chegar 10 minutos antes do turno.', 'Usar a touca e o avental na cozinha.']);
    expect(reg.clausulas.at(-1)!.texto).toContain('Recusar uma convocação nunca é falta');
    expect(doc(montar({ vinculo: 'clt_5x2' }), 'regras').clausulas.at(-1)!.texto).not.toContain('convocação');
    for (const regras of [null, { texto: '   ', versao: '2026-12-20' }]) {
      const sem = montar({ regras });
      expect(doc(sem, 'regras')).toBeUndefined();
      expect(titulos(sem)).not.toContain('Regulamento interno');
      expect(sem.versaoTexto).toBe('intermitente-v2+vt-v2');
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

  it('a imagem fica fora do contrato; o termo à parte tem as cinco cláusulas do modelo e o prazo um só', () => {
    for (const vinculo of ['intermitente', 'clt_12x36', 'clt_5x2'] as const) {
      expect(clausula(montar({ vinculo }), 'Imagem e voz')).toContain('não autoriza o uso da imagem nem da voz em propaganda');
    }
    const termo = montar({ tipo: 'termo_imagem' }).conteudo.documentos[0];
    expect(termo.abertura).toContain('Burger da Praça Alimentos Ltda, CNPJ 11.222.333/0001-81');
    expect(termo.clausulas.map((x) => x.titulo)).toEqual([
      '1. Para quê',
      '2. Onde',
      '3. Voluntário e sem pagamento',
      '4. Prazo e desistência',
      '5. Dados pessoais',
    ]);
    const texto = termo.clausulas.map((x) => x.texto).join(' ');
    expect(texto).toContain('atinja a honra');
    expect(texto).toContain('Vale por 12 meses a partir da assinatura e acaba antes se o contrato de trabalho terminar');
    expect(texto).toContain('em até 15 dias úteis');
    expect(texto).toContain('impressos já feitos');
    // Sem o CNPJ (o termo não o exige), a frase não fica com a vírgula solta.
    const semCnpj = montar({ tipo: 'termo_imagem', empregadora: { ...BASE.empregadora, cnpj: null } }).conteudo.documentos[0];
    expect(semCnpj.abertura).toContain('autoriza a Burger da Praça Alimentos Ltda, a usar');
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
    expect(titulos(c).slice(0, 5)).toEqual(['Função e local', 'Como é este contrato', 'Jornada', 'Domingos', 'Salário']);
    expect(clausula(c, 'Jornada')).toContain('das 19:00 às 03:40, com intervalo de 60 min');
    expect(clausula(c, 'Ponto, noite e hora extra')).toContain('adicional de 20%');
    const d = montar({ vinculo: 'clt_12x36' });
    expect(clausula(d, 'Jornada')).toContain('a convenção coletiva de trabalho vigente desde 01/06/2026');
    // Nada do intermitente no CLT.
    expect(JSON.stringify(doc(c, 'contrato'))).not.toMatch(/convoca/);
  });

  it('o gênero não informado sai neutro, sem "undefined", espaço dobrado nem "por a empregada" em documento nenhum', () => {
    for (const sexo of ['F', 'M', null] as const) {
      for (const tipo of ['admissao', 'termo_imagem'] as const) {
        for (const vinculo of ['intermitente', 'clt_12x36', 'clt_5x2'] as const) {
          const e = montar({ tipo, vinculo, periculosidadePct: 30, pessoa: { ...BASE.pessoa, sexo } });
          const t = JSON.stringify(e.conteudo.documentos);
          expect(t).not.toMatch(/undefined|null,null|NaN| {2}|\.\./);
          expect(t).not.toMatch(/\b(por|de|em|a) [ao] (empregad|pessoa empregada)/);
        }
      }
    }
  });

  it('a assinatura nunca fica em folha solta: a última cláusula vai na mesma página, seja qual for o tamanho do regulamento', async () => {
    let trocasDePagina = 0;
    let antes = 0;
    for (let artigos = 12; artigos <= 60; artigos++) {
      const texto = Array.from({ length: artigos }, (_, i) => `Art. ${i + 1} - Uma regra da loja, escrita aqui só para encher a linha do papel.`).join('\n');
      const e = montar({ regras: { texto, versao: '2026-12-20' } });
      const pdf = await gerarPdfDoEnvelope({ envelopeId: '0f5c2a52-0000-4000-8000-000000000000', conteudo: e.conteudo, conteudoSha256: 'a'.repeat(64), versaoTexto: e.versaoTexto, modo: 'papel' });
      const fecho = paginasDoPdf(pdf).filter((p) => p.includes('Declaração de leitura e aceite'));
      expect(fecho).toHaveLength(3);
      expect(fecho[0]).toContain('Assinatura. ');
      expect(fecho[1]).toContain('Compromisso. ');
      expect(fecho[2]).toContain('Como este regulamento vale. ');
      for (const p of fecho) expect(p).toContain('Rafael Mota, pela Burger da Praça');
      const paginas = paginasDoPdf(pdf).length;
      if (antes && paginas !== antes) trocasDePagina++;
      antes = paginas;
    }
    // A faixa de tamanhos passa mesmo por viradas de página (senão o teste não provaria nada).
    expect(trocasDePagina).toBeGreaterThan(0);
  });

  it('o PDF sai nos dois jeitos, com o aviso e as assinaturas na mesma página', async () => {
    for (const modo of ['papel', 'eletronico'] as const) {
      const e = montar();
      const pdf = await gerarPdfDoEnvelope({ envelopeId: '0f5c2a52-0000-4000-8000-000000000000', conteudo: e.conteudo, conteudoSha256: 'a'.repeat(64), versaoTexto: e.versaoTexto, modo });
      expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
      // O contrato em até 3 páginas, o vale e o regulamento em 1 cada.
      const paginas = pdf.toString('latin1').match(/\/Type \/Page\b/g)!.length;
      expect(paginas).toBeGreaterThanOrEqual(3);
      expect(paginas).toBeLessThanOrEqual(5);
    }
  });
});
