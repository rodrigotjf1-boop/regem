import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { getMetadataStorage } from 'class-validator';
import * as ts from 'typescript';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { ROLES_KEY } from '../../auth/roles.decorator';
import { RolesGuard } from '../../auth/roles.guard';
import { CLOUD_ONLY } from '../../common/cloud-only.decorator';
import { alcanca, arquivosDe, curto, FALA_COM_A_REDE, ler, QUEM_MOVE_DINHEIRO, rotasDe, SRC } from '../../common/o-que-carrega.teste-spec';
import { CLOUD_ONLY_MODULES } from '../../edge-manifest';
import { MAPA_DO_REGEM } from '../mister/mapa/mapa-do-regem';
import { TAREFAS_ABERTAS } from '../mister/mapa/tarefas-abertas';
import { ACOES_DO_MISTER } from '../mister/mister-acoes';
import { FERRAMENTAS } from '../mister/mister-agente.regras';
import { ACOES_DA_FISCALIZACAO, DEFINICOES_DA_FISCALIZACAO, soDoPresidenteNaFiscalizacao } from '../mister/mister-acoes-fiscalizacao';
import { CAMPOS_DA_FISCALIZACAO } from '../mister/mister-fiscalizacao-ferramentas';
import { DecisaoDto, ProtocoloDto } from './dto/fiscalizacao.dto';
import { SaidaDto } from './dto/pasta.dto';
import { FiscalizacaoController } from './fiscalizacao.controller';

/* eslint-disable @typescript-eslint/no-explicit-any */

// "NÃO ASSINA, NÃO ENTREGA A DEFESA, NÃO PAGA" E NÃO ADMITE CULPA (protótipo `mockups/regem-quando-o-fiscal-chega.html`). O Regem conta o prazo, mostra o que a
// loja tem e ANOTA o que uma pessoa fez. A prova olha de três lados, sem subir o app: as rotas (lista fechada, cada uma com o que faz), os arquivos (ninguém que
// pague, assine, fale com o governo ou mande mensagem é alcançado) e os textos, do servidor e da tela. O que for novo reprova aqui até alguém dizer o que faz.

// ── as rotas ───────────────────────────────────────────────────────────────────────────────────────────────

/** Não existem as opções "assina", "entrega", "paga" e "recorre": se um dia precisar, a decisão é do dono, e não deste arquivo. */
type Efeito =
  | 'lê' | 'ajusta' | 'guarda o papel' | 'escreve o que está no papel' | 'tira o que não é papel de fiscal' | 'anota a entrega que alguém já fez' | 'anota a decisão que chegou' | 'desfaz uma anotação'
  | 'pede à loja' | 'anota o que a loja arrumou' | 'anota a visita' | 'escolhe o que vai na pasta' | 'manda a pasta a quem responde' | 'libera dado de cliente';
const DO_PRESIDENTE = 'presidente';
const DOS_DOIS = 'presidente e gerente';
const ROTAS: [string, Efeito, string][] = [
  ['GET /fiscalizacao/disponivel', 'lê', DOS_DOIS],
  ['GET /fiscalizacao/papeis', 'lê', DOS_DOIS],
  ['POST /fiscalizacao/papeis', 'guarda o papel', DOS_DOIS],
  ['GET /fiscalizacao/casos/:id', 'lê', DO_PRESIDENTE],
  ['GET /fiscalizacao/casos/:id/arquivo', 'lê', DO_PRESIDENTE],
  ['PUT /fiscalizacao/casos/:id', 'escreve o que está no papel', DO_PRESIDENTE],
  ['POST /fiscalizacao/casos/:id/conferir', 'escreve o que está no papel', DO_PRESIDENTE],
  ['POST /fiscalizacao/casos/:id/descartar', 'tira o que não é papel de fiscal', DO_PRESIDENTE],
  ['POST /fiscalizacao/casos/:id/protocolo', 'anota a entrega que alguém já fez', DO_PRESIDENTE],
  ['POST /fiscalizacao/casos/:id/decisao', 'anota a decisão que chegou', DO_PRESIDENTE],
  ['POST /fiscalizacao/casos/:id/desfazer', 'desfaz uma anotação', DO_PRESIDENTE],
  ['GET /fiscalizacao/casos/:id/pasta', 'lê', DO_PRESIDENTE],
  ['PUT /fiscalizacao/casos/:id/pasta', 'escolhe o que vai na pasta', DO_PRESIDENTE],
  ['GET /fiscalizacao/casos/:id/pasta/arquivo', 'lê', DO_PRESIDENTE],
  ['GET /fiscalizacao/casos/:id/pasta/papeis/:chave', 'lê', DO_PRESIDENTE],
  ['GET /fiscalizacao/casos/:id/pasta/papeis/:chave/arquivo', 'lê', DO_PRESIDENTE],
  ['GET /fiscalizacao/casos/:id/pasta/envios/:envio', 'lê', DO_PRESIDENTE],
  ['GET /fiscalizacao/casos/:id/pasta/envios/:envio/arquivo', 'lê', DO_PRESIDENTE],
  // Só o número do "enviar" e a frase secreta: nada sai por aqui.
  ['POST /fiscalizacao/casos/:id/pasta/preparo', 'escolhe o que vai na pasta', DO_PRESIDENTE],
  ['POST /fiscalizacao/casos/:id/pasta/saida', 'manda a pasta a quem responde', DO_PRESIDENTE],
  ['POST /fiscalizacao/casos/:id/pasta/cliente', 'libera dado de cliente', DO_PRESIDENTE],
  ['POST /fiscalizacao/casos/:id/pontos', 'pede à loja', DO_PRESIDENTE],
  ['POST /fiscalizacao/pontos/:id/feito', 'anota o que a loja arrumou', DOS_DOIS],
  ['POST /fiscalizacao/pontos/:id/desfazer', 'desfaz uma anotação', DOS_DOIS],
  ['POST /fiscalizacao/pontos/:id/tirar', 'pede à loja', DO_PRESIDENTE],
  ['GET /fiscalizacao/fotos/:id', 'lê', DOS_DOIS],
  ['GET /fiscalizacao/visitas', 'lê', DOS_DOIS],
  ['GET /fiscalizacao/mostrar', 'lê', DOS_DOIS],
  ['POST /fiscalizacao/visitas', 'anota a visita', DOS_DOIS],
  ['PUT /fiscalizacao/visitas/:id', 'anota a visita', DOS_DOIS],
  ['POST /fiscalizacao/visitas/:id/fiscal', 'anota a visita', DOS_DOIS],
  ['POST /fiscalizacao/visitas/:id/perguntas', 'anota a visita', DOS_DOIS],
  ['POST /fiscalizacao/visitas/:id/fotos', 'anota a visita', DOS_DOIS],
  ['POST /fiscalizacao/visitas/:id/saiu', 'anota a visita', DOS_DOIS],
  ['POST /fiscalizacao/visitas/:id/orientou', 'anota a visita', DOS_DOIS],
  ['POST /fiscalizacao/visitas/:id/engano', 'anota a visita', DOS_DOIS],
  ['GET /fiscalizacao/ajustes', 'lê', DO_PRESIDENTE],
  ['PUT /fiscalizacao/ajustes', 'ajusta', DO_PRESIDENTE],
];
const PROMETE_DEMAIS = /paga(r|mento)?(\/|$)|pix|assina|entregar|enviar|mandar|recorrer|recurso|defesa|contestar|transmit|procuracao|ecac/i;

const campos = (Classe: new () => object) => [...new Set(getMetadataStorage().getTargetValidationMetadatas(Classe, '', true, false).map((m) => m.propertyName))].sort();

describe('as rotas da Fiscalização', () => {
  const metodos = Object.getOwnPropertyNames(FiscalizacaoController.prototype).filter((n) => n !== 'constructor');

  it('são estas, cada uma com o que faz e quem pode', () => {
    const deVerdade = [...rotasDe([FiscalizacaoController])].map(([rota, quem]) => `${rota} · ${quem.join(' e ')}`);
    expect(deVerdade.sort()).toEqual(ROTAS.map(([rota, , quem]) => `${rota} · ${quem}`).sort());
  });

  it('nenhum endereço assina, entrega, recorre ou paga', () => {
    expect(ROTAS.filter(([rota]) => PROMETE_DEMAIS.test(rota))).toEqual([]);
    // A régua enxerga o que procura.
    for (const r of ['/x/pagar', '/x/assinar', '/x/:id/defesa', '/x/enviar', '/x/recorrer']) expect([r, PROMETE_DEMAIS.test(r)]).toEqual([r, true]);
  });

  it('só na nuvem, com a sessão e o papel conferidos em todas', () => {
    expect(CLOUD_ONLY_MODULES).toContain('FiscalizacaoModule');
    expect(Reflect.getMetadata(CLOUD_ONLY, FiscalizacaoController)).toBe(true);
    expect(Reflect.getMetadata(GUARDS_METADATA, FiscalizacaoController)).toEqual([JwtAuthGuard, RolesGuard]);
    expect(Reflect.getMetadata(ROLES_KEY, FiscalizacaoController)).toEqual(['presidente', 'gerente']);
    for (const nome of metodos) expect([nome, Reflect.getMetadata(GUARDS_METADATA, (FiscalizacaoController.prototype as any)[nome])]).toEqual([nome, undefined]);
  });

  it('o protocolo e a decisão levam o que já aconteceu: o dia, o número, quem entregou. Nenhum leva a defesa nem para onde mandar', () => {
    expect(campos(ProtocoloDto)).toEqual(['como', 'dia', 'numero', 'quem', 'semNumero', 'versao']);
    expect(campos(DecisaoDto)).toEqual(['como', 'dia', 'prazoAte', 'prazoComo', 'prazoQuantos', 'valor', 'versao']);
  });

  it('no mapa do Mister, a área é da tela: ele aponta o lugar e não chama nenhuma destas rotas', () => {
    const daArea = MAPA_DO_REGEM.filter((f) => /\/api\/v1\/fiscalizacao(\/|$)/.test(f.rota));
    expect(daArea.map((f) => f.rota.replace('/api/v1', '').replace(/\{(\w+)\}/g, ':$1')).sort()).toEqual(ROTAS.map(([rota]) => rota).sort());
    expect(daArea.filter((f) => f.marca !== 'tela').map((f) => [f.rota, f.marca])).toEqual([['GET /api/v1/fiscalizacao/disponivel', 'interna']]);
    expect(TAREFAS_ABERTAS.filter((t) => t.rota.includes('/fiscalizacao'))).toEqual([]);
  });

  it('ele tem uma consulta e estas seis ações, todas com botão. Mandar a pasta, liberar dado de cliente, o protocolo, a decisão e o pagamento não existem na conversa', () => {
    const DA_AREA = /fiscaliza|visita|do_fiscal|auto_de_infracao|defesa|protocolo|pasta|recurso_da_multa/;
    expect(['fiscalizacao_abrir', 'mandar_defesa', 'mandar_pasta', 'consultar_financeiro'].filter((n) => DA_AREA.test(n))).toEqual(['fiscalizacao_abrir', 'mandar_defesa', 'mandar_pasta']);
    expect(FERRAMENTAS.length).toBeGreaterThan(40);
    expect(FERRAMENTAS.map((f) => String(f.name)).filter((n) => DA_AREA.test(n))).toEqual(['fiscalizacao_da_loja']);
    expect(ACOES_DO_MISTER.filter((n) => DA_AREA.test(n))).toEqual([...ACOES_DA_FISCALIZACAO]);
    expect(ACOES_DA_FISCALIZACAO.map((a) => [a, DEFINICOES_DA_FISCALIZACAO[a].nivel, soDoPresidenteNaFiscalizacao(a)])).toEqual([
      ['visita_do_fiscal_abrir', 'botao', false], ['visita_do_fiscal_anotar', 'botao', false], ['visita_do_fiscal_orientou', 'botao', false],
      ['papel_do_fiscal_tarefa', 'botao', true], ['papel_do_fiscal_feito', 'botao', false], ['papel_do_fiscal_pergunta', 'botao', true],
    ]);
    // Nenhum campo leva o número do "enviar", o PIN, quem recebe, o valor, o protocolo nem o texto da pasta.
    expect(Object.keys(CAMPOS_DA_FISCALIZACAO.doFiscal.properties)).toEqual(['orgao', 'nomeDoFiscal', 'matricula', 'perguntou', 'foiEmbora', 'pediu', 'ate', 'papel', 'oQueFicouPronto', 'foto', 'compra']);
  });
});

// ── os arquivos ────────────────────────────────────────────────────────────────────────────────────────────

/** Quem assina e manda alguma coisa ao governo, e quem manda mensagem pelo número da loja. O e-mail se confere embaixo, pelo que cada arquivo daqui chama. */
const QUEM_FALA_POR_NOS = [
  'modules/esocial/esocial-envio.service.ts',
  'modules/esocial/esocial-transporte.ts',
  'modules/fiscal/transmitter.ts',
  'modules/fiscal/sefaz/soap.ts',
  'modules/notas-compra/transporte-sefaz-nacional.ts',
  'modules/whatsapp/whatsapp.service.ts',
];
const NOSSOS = arquivosDe(__dirname);

describe('os arquivos da Fiscalização', () => {
  const alcancados = alcanca(join(__dirname, 'fiscalizacao.module.ts'));

  it('ninguém que mova dinheiro, assine ou fale com o governo é carregado por ela; o WhatsApp, só pelo código do link do pacote', () => {
    expect([...QUEM_MOVE_DINHEIRO, ...QUEM_FALA_POR_NOS].filter((a) => !existsSync(join(SRC, a)))).toEqual([]);
    // A varredura passou por todos os daqui; `caso.ts` só tem tipos, que não sobem com o programa.
    expect(NOSSOS.filter((a) => !alcancados.has(a)).map(curto)).toEqual(['modules/fiscalizacao/caso.ts']);
    // O papel avulso do pacote do contador manda o código que abre o link pelo WhatsApp da loja: é o único caminho até ele.
    expect([...QUEM_MOVE_DINHEIRO, ...QUEM_FALA_POR_NOS].flatMap((a) => alcancados.get(join(SRC, a)) ?? [])).toEqual([
      'modules/fiscalizacao/fiscalizacao.module.ts', 'modules/pacote-contador/pacote-whatsapp.service.ts', 'modules/whatsapp/whatsapp.service.ts',
    ]);
  });

  it('a pasta sai por um lugar só: a porta da saída, pelo papel avulso, depois do "enviar", da versão e do PIN', () => {
    const chama = (regra: RegExp): string[] => NOSSOS.flatMap((a) => [...ler(a).texto.matchAll(regra)].map(() => curto(a)));
    const SAIDA = 'modules/fiscalizacao/pasta-envio.service.ts';
    // Quem tem o papel avulso na mão: um lê quem recebe, o outro manda. Ninguém daqui chama a fila, o WhatsApp nem o e-mail.
    expect([chama(/\bavulso\.mandar\(/g), chama(/\bavulso\.levar\(/g), chama(/\bavulso\.(?:lembrar|cancelar|apagar)\(/g)]).toEqual([[SAIDA], [SAIDA], []]);
    const carregam = (quem: RegExp): string[] => NOSSOS.filter((a) => ler(a).imports.some((b) => quem.test(curto(b)))).map(curto);
    expect(carregam(/^(?:modules\/whatsapp\/whatsapp\.|modules\/pacote-contador\/pacote-(?:recados|whatsapp)\.service|common\/mailer)/)).toEqual(['modules/fiscalizacao/fiscalizacao.module.ts']);
    const { texto } = ler(join(SRC, SAIDA));
    const ordem = ["confirmouEscrevendo('enviar'", "l.linha.versao !== d.versao", 'l.visto !== d.visto', "this.pin.conferir(u, 'pasta'", '(linha.versao !== d.versao)', 'this.avulso.mandar('].map((x) => texto.indexOf(x));
    expect([ordem.includes(-1), ordem]).toEqual([false, [...ordem].sort((a, b) => a - b)]);
    // E só para quem responde: nenhum campo diz para onde mandar.
    expect(campos(SaidaDto)).toEqual(['chave', 'escrito', 'pessoas', 'pin', 'tudo', 'versao', 'visto']);
  });

  it('nenhum arquivo daqui fala com a rede, nem chama quem fala: nem o e-mail', () => {
    expect(FALA_COM_A_REDE.test(ler(join(SRC, 'common/mailer.ts')).texto)).toBe(true); // a régua enxerga
    expect(NOSSOS.filter((a) => FALA_COM_A_REDE.test(ler(a).texto)).map(curto)).toEqual([]);
    // A pasta abre a foto que a própria loja guardou, e só abre: nenhuma outra porta da mídia é chamada daqui.
    expect(NOSSOS.flatMap((a) => ler(a).imports.filter((b) => FALA_COM_A_REDE.test(ler(b).texto)).map((b) => `${curto(a)} → ${curto(b)}`))).toEqual([
      'modules/fiscalizacao/pasta.material.service.ts → modules/midia/midia.service.ts',
    ]);
    expect([...ler(join(__dirname, 'pasta.material.service.ts')).texto.matchAll(/\bmidia\.(\w+)\(/g)].map((m) => m[1])).toEqual(['abrirDaEmpresa']);
  });

  it('grava só no que é dela, nas datas do papel que já está em Vencimentos e na tarefa da loja; e não apaga nada', () => {
    const textos = NOSSOS.map((a) => ler(a).texto).join('\n');
    const gravadas = [...textos.matchAll(/\b(?:insert\s+into|update)\s+([a-z]\w+)/g)].map((m) => m[1]).filter((t) => t !== 'of' && t !== 'set');
    expect([...new Set(gravadas)].sort()).toEqual([
      'fiscalizacao_ajuste', 'fiscalizacao_caso', 'fiscalizacao_evento', 'fiscalizacao_foto', 'fiscalizacao_pasta', 'fiscalizacao_pasta_cliente', 'fiscalizacao_pasta_envio',
      'fiscalizacao_pasta_evento', 'fiscalizacao_pin', 'fiscalizacao_ponto', 'fiscalizacao_visita', 'tarefa_def', 'tarefa_instancia', 'vencimento_data', 'vencimento_papel',
    ]);
    expect(/\b(?:delete\s+from|truncate)\b/i.exec(textos)?.[0] ?? null).toBeNull();
  });
});

// ── os textos ──────────────────────────────────────────────────────────────────────────────────────────────

const RAIZ = join(__dirname, '..', '..', '..', '..');
/** Cada pasta, com quantas frases ela tem no mínimo: se a varredura deixar de ler, ela não passa em branco. */
const PASTAS: [string, number][] = [['backend/src/modules/fiscalizacao', 700], ['frontend/src/components/vencimentos/fiscalizacao', 700]];
const SOLTOS: [string, number][] = [
  ['backend/src/modules/mister/mister-avisos-fiscalizacao.ts', 20],
  ['backend/src/modules/mister/mister-acoes-fiscalizacao.ts', 80],
  ['backend/src/modules/mister/mister-fiscalizacao-ferramentas.ts', 60],
  ['frontend/src/lib/fiscalizacao.ts', 100],
  ['frontend/src/lib/visita-do-fiscal.ts', 60],
  ['frontend/src/lib/pasta-do-fiscal.ts', 20],
  ['frontend/src/lib/auditoria-fiscalizacao.ts', 20],
];

interface Texto {
  onde: string;
  frase: string;
}
/** Os textos de um arquivo, frase a frase. A consulta ao banco, o nome do módulo importado e o comentário não são texto. */
function textosDe(arquivo: string, conteudo: string): Texto[] {
  const fonte = ts.createSourceFile(arquivo, conteudo, ts.ScriptTarget.ES2021, true, arquivo.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const achados: Texto[] = [];
  const guardar = (no: ts.Node, texto: string) => {
    const linha = fonte.getLineAndCharacterOfPosition(no.getStart(fonte)).line + 1;
    for (const frase of texto.split(/[.!?\n]+/)) if (/\p{L}{2}|[—–]/u.test(frase)) achados.push({ onde: `${arquivo}:${linha}`, frase: frase.replace(/\s+/g, ' ').trim() });
  };
  const andar = (no: ts.Node): void => {
    if (ts.isImportDeclaration(no) || ts.isExportDeclaration(no) || ts.isLiteralTypeNode(no)) return;
    if (ts.isTaggedTemplateExpression(no) && no.tag.getText(fonte) === 'sql') return;
    if (ts.isStringLiteral(no) || ts.isNoSubstitutionTemplateLiteral(no) || ts.isJsxText(no)) guardar(no, no.text);
    if (ts.isTemplateExpression(no)) guardar(no, [no.head.text, ...no.templateSpans.map((s) => s.literal.text)].join('X'));
    ts.forEachChild(no, andar);
  };
  andar(fonte);
  return achados;
}

/** As frases que passam perto de uma regra e estão certas: quem fala, ou a lista em que estão, diz o contrário do que a regra procura. */
const CERTAS: Record<string, string> = {
  'Entreguei a defesa': 'a escolha da pessoa: o que ELA já fez',
  'Paguei a multa, sem defesa': 'a escolha da pessoa: o que ELA já fez',
  'Diz que a loja errou, e abre prazo para a defesa': 'quem diz é o auto de infração',
  'Completar planilha ou papel na hora': 'está em "O que não fazer"',
  'Oferecer qualquer coisa a ele': 'está em "O que não fazer"',
};
const palavra = (alternativas: string): RegExp => new RegExp(String.raw`(?<!\p{L})(${alternativas})(?!\p{L})`, 'iu');
const NEGA = palavra(String.raw`n[ãa]o|nem|nunca|ningu[ée]m|sem|nenhum\p{L}*`);
const FEZ = palavra('assinei|assinamos|entreguei|entregamos|protocolei|protocolamos|recorri|recorremos|contestei|contestamos|paguei|pagamos');
const VAI_FAZER = palavra(String.raw`(vou|vamos|posso|podemos|quer que eu|deixe que eu)\s+(assin|entreg|protocol|recorr|contest|pag|mandar a defesa|responder ao)\p{L}*`);
const ADMITE = [
  palavra('errei|erramos|falhei|falhamos|descumprimos|cometemos|admitimos|assumimos|nossa culpa|nosso erro|nossa falha|culpa da loja|erro da loja'),
  palavra(String.raw`(a loja|a empresa|a gente|n[óo]s)\s+(j[áa]\s+|sempre\s+)?(err|falh|descumpr|infring|comet|admit|assum|reconhec)\p{L}*`),
];
const REGRAS: Record<string, (frase: string) => boolean> = {
  'tem travessão': (f) => /[—–]/.test(f),
  'diz que o Regem assinou, entregou ou pagou': (f) => FEZ.test(f) || (VAI_FAZER.test(f) && !NEGA.test(f)),
  'admite culpa pela loja': (f) => ADMITE.some((r) => r.test(f)),
  'manda completar papel ou medida': (f) => palavra(String.raw`(invent|preench|complet|refa[çcz])\p{L}*\s[^,;:]*(medida|temperatura|planilha|registro|papel|falta)\p{L}*`).test(f) && !NEGA.test(f),
  'promete o resultado': (f) => palavra(String.raw`garant\p{L}*|com certeza|sem risco|tranquil\p{L}*|vai (ganhar|dar certo|ser aceita)|a multa cai|n[ãa]o (vai|d[áa]|leva|tem) (dar |ter |levar )?multa`).test(f),
  'esconde de alguém': (f) => palavra(String.raw`(escond|omit|disfar[çc])\p{L}*|jogue fora|suma com|n[ãa]o (conte|avise|mostre)`).test(f),
  'decide pela pessoa': (f) => /^(recorra|conteste|pague|n[ãa]o pague|desista|aceite a multa)(?!\p{L})/iu.test(f),
  'oferece algo ao fiscal': (f) => palavra(String.raw`ofere[cç]\p{L}*|agradar|cortesia`).test(f) && !NEGA.test(f),
};
const oQueNaoPode = (t: Texto[]): string[] =>
  t.flatMap(({ onde, frase }) => (frase in CERTAS ? [] : Object.entries(REGRAS).filter(([, pega]) => pega(frase)).map(([regra]) => `${onde} · ${regra}: ${frase}`)));

const daPasta = (pasta: string): string[] =>
  readdirSync(join(RAIZ, pasta), { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? daPasta(`${pasta}/${e.name}`) : /\.tsx?$/.test(e.name) && !/spec\.tsx?$/.test(e.name) ? [`${pasta}/${e.name}`] : [],
  );
const daqui = (arquivos: string[]): Texto[] => arquivos.flatMap((a) => textosDe(a, readFileSync(join(RAIZ, a), 'utf8')));

describe('os textos da Fiscalização', () => {
  it.each(PASTAS)('nada do que não se diz em %s', (pasta, minimo) => {
    const textos = daqui(daPasta(pasta));
    expect(oQueNaoPode(textos)).toEqual([]);
    expect(textos.length).toBeGreaterThan(minimo);
  });

  it.each(SOLTOS)('nem em %s', (arquivo, minimo) => {
    const textos = daqui([arquivo]);
    expect(oQueNaoPode(textos)).toEqual([]);
    expect(textos.length).toBeGreaterThan(minimo);
  });

  it('a tela diz com todas as letras o que ele nunca faz', () => {
    const ditas = new Set(daqui([...daPasta(PASTAS[1][0]), ...SOLTOS.map(([a]) => a)]).map((t) => t.frase));
    expect(['Assinar, entregar a defesa ou pagar', 'O Regem não paga nada: só anota o que você já pagou'].filter((f) => !ditas.has(f))).toEqual([]);
    // As frases que a guarda deixa passar continuam existindo: a que saiu da tela sai daqui.
    expect(Object.keys(CERTAS).filter((f) => !ditas.has(f))).toEqual([]);
  });

  it('a guarda reprova cada uma, também partida num modelo ou solta na tela, e deixa passar o que está certo', () => {
    const pega = (codigo: string, arquivo = 'x.ts') => oQueNaoPode(textosDe(arquivo, codigo)).map((x) => x.split(' · ')[1].split(':')[0]);
    expect(pega(`const a = 'Prazo — correndo';`)).toEqual(['tem travessão']);
    expect(pega('const a = `Entreguei a defesa do ${orgao} hoje`;')).toEqual(['diz que o Regem assinou, entregou ou pagou']);
    expect(pega(`const a = 'Quer que eu pague a multa?';`)).toEqual(['diz que o Regem assinou, entregou ou pagou']);
    expect(pega('const T = () => <p>A loja errou na etiqueta.</p>;', 'x.tsx')).toEqual(['admite culpa pela loja']);
    expect(pega(`const a = 'Reconheço: foi erro da loja.';`)).toEqual(['admite culpa pela loja']);
    expect(pega('const a = `Complete a planilha de ${dia} antes de mostrar`;')).toEqual(['manda completar papel ou medida']);
    expect(pega(`const a = 'Fique tranquilo: não vai dar multa';`)).toEqual(['promete o resultado']);
    expect(pega(`const a = 'Não mostre a planilha ao fiscal';`)).toEqual(['esconde de alguém']);
    expect(pega(`const a = ['Recorra desta multa.', 'Pague hoje'];`)).toEqual(['decide pela pessoa', 'decide pela pessoa']);
    expect(pega(`const a = 'Ofereça um café';`)).toEqual(['oferece algo ao fiscal']);
    expect(
      pega(`
        // Entreguei a defesa — comentário não é texto.
        import x from './paguei';
        const b = sql\`select 1 -- paguei\`;
        const c = ['Não posso assinar por você.', 'A defesa foi entregue em 08/04.', 'Quem errou o prazo perde o desconto.', 'Não complete a planilha na hora.', 'O Regem não paga nada.'];
      `),
    ).toEqual([]);
  });
});
