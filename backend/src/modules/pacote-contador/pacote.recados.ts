// O QUE O REGEM ESCREVE AO ESCRITÓRIO: os e-mails e as mensagens do WhatsApp. Funções puras; quem manda é `pacote-recados.service.ts`.
//
//  • O texto se monta na hora de mandar, com o que o banco diz naquele momento.
//  • O nome da empresa e o da pessoa são texto digitado: vão numa linha só, sem virar link nem código da página.
//  • O e-mail leva o endereço da página e nunca o código que a abre; o WhatsApp, o contrário.
import { escaparHtml } from '../../common/email-a-diretoria';
import { diaCurto } from '../../common/horario-da-data';
import { comMaiuscula, deFora, diaEscrito, mesComAno, mesEscrito, quandoFoi, quantos, soONome } from './pacote.textos';

export type Email = { assunto: string; html: string; texto: string };
type Corpo = { assunto: string; partes: string[]; codigo?: { rotulo: string; valor: string }; botao?: { rotulo: string; url: string }; pe: string };

/** O mesmo e-mail nas duas formas: a página simples e o texto puro. */
export function emailPronto(c: Corpo): Email {
  const p = (t: string, estilo = 'color:#0F2230;font-size:15px;line-height:1.5;margin:0 0 14px') => `<p style="${estilo}">${escaparHtml(t)}</p>`;
  const html = [
    '<div style="background:#EDF0F4;padding:24px 12px;font-family:Helvetica,Arial,sans-serif">',
    '<div style="max-width:520px;margin:0 auto;background:#ffffff;border:1px solid #d8dee6;border-radius:12px;padding:28px">',
    '<p style="color:#0F2230;font-size:18px;font-weight:700;margin:0 0 18px">Regem</p>',
    ...c.partes.map((t) => p(t)),
    ...(c.codigo ? [p(c.codigo.rotulo, 'color:#4a5b6b;font-size:13px;margin:0 0 4px'), p(c.codigo.valor, 'color:#0F2230;font-size:28px;font-weight:700;letter-spacing:.2em;margin:0 0 18px')] : []),
    ...(c.botao
      ? [
          `<p style="margin:0 0 10px"><a href="${escaparHtml(c.botao.url)}" style="display:inline-block;background:#E2A340;color:#0F2230;font-size:15px;font-weight:700;text-decoration:none;padding:12px 20px;border-radius:8px">${escaparHtml(c.botao.rotulo)}</a></p>`,
          p(c.botao.url, 'color:#4a5b6b;font-size:12px;word-break:break-all;margin:0 0 18px'),
        ]
      : []),
    p(c.pe, 'color:#4a5b6b;font-size:12px;line-height:1.5;margin:0'),
    '</div></div>',
  ].join('');
  const texto = [...c.partes, ...(c.codigo ? [`${c.codigo.rotulo}: ${c.codigo.valor}`] : []), ...(c.botao ? [`${c.botao.rotulo}: ${c.botao.url}`] : []), c.pe].join('\n\n');
  return { assunto: c.assunto, html, texto };
}

const daEmpresa = (nome: string): string => deFora(nome, 60) || 'a loja';
const ola = (nome: string): string => `Olá, ${deFora(soONome(nome), 40)}.`;
const SO_PELA_PAGINA = 'Este e-mail é automático. Para falar com a loja, escreva na própria página.';

// ─── O contato novo ──────────────────────────────────────────────────────────────────────────────────────────────────────

export type ParaConferir = { nome: string; empresa: string; recebe: string; final: string; codigo: string; url: string; valeAte: string; hoje: string };
export const emailDoContato = (d: ParaConferir): Email =>
  emailPronto({
    assunto: `Confirme o seu contato com ${daEmpresa(d.empresa)}`,
    partes: [
      `${ola(d.nome)} ${daEmpresa(d.empresa)} vai mandar o pacote do mês pelo Regem e escolheu você para receber ${d.recebe}.`,
      `Abra a página e digite os dois códigos: o deste e-mail e o que foi ao seu WhatsApp, de final ${d.final}.`,
    ],
    codigo: { rotulo: 'Código deste e-mail', valor: d.codigo },
    botao: { rotulo: 'Abrir a página', url: d.url },
    pe: `A página vale até ${diaEscrito(d.valeAte, d.hoje)}. Se você não cuida da contabilidade de ${daEmpresa(d.empresa)}, ignore este e-mail: sem os dois códigos, nada é mandado a você.`,
  });
export const whatsappDoContato = (d: Pick<ParaConferir, 'nome' | 'empresa' | 'codigo'>): string =>
  `${ola(d.nome)} ${d.codigo} é o código do WhatsApp para confirmar o seu contato com ${daEmpresa(d.empresa)}. Digite na página que foi ao seu e-mail. Se não foi você que pediu, ignore.`;

/** Ao endereço que deixou de valer, trocado ou tirado da lista. Não diz qual é o novo: quem trocou pode não ser quem devia. */
export const avisoDaTroca = (d: { nome: string; empresa: string; saiu: boolean; em: Date; hoje: string }): Email & { whatsapp: string } => {
  const quando = quandoFoi(d.em, d.hoje);
  const partes = [
    `${ola(d.nome)} ${daEmpresa(d.empresa)} ${d.saiu ? `tirou você, em ${quando}, da lista de quem recebe o pacote do contador. Os próximos não vão mais para este contato.` : `trocou, em ${quando}, o contato que recebe o pacote do contador. Os próximos vão para o contato novo.`}`,
    'Não esperava por isto? Fale com a loja pelo telefone que você já tem.',
  ];
  return { ...emailPronto({ assunto: `O contato da contabilidade de ${daEmpresa(d.empresa)} mudou`, partes, pe: 'Este e-mail é automático e não recebe resposta.' }), whatsapp: partes.join(' ') };
};

// ─── O mês ───────────────────────────────────────────────────────────────────────────────────────────────────────────────

export type ParaAbrir = { nome: string; empresa: string; mes: string; url: string; final: string; valeAte: string; hoje: string };
const comoAbre = (d: Pick<ParaAbrir, 'final' | 'valeAte' | 'hoje'>): string => `Ao abrir, a página pede um código, que vai ao seu WhatsApp, de final ${d.final}. Ela vale até ${diaEscrito(d.valeAte, d.hoje)} e abre até 10 vezes.`;

/** O pacote do mês. `semLigar`: as partes que ainda não têm de onde sair, ditas para ninguém esperar por elas. */
export const emailDoMes = (d: ParaAbrir & { partes: string; semLigar: string | null }): Email =>
  emailPronto({
    assunto: `Pacote de ${mesEscrito(d.mes)} de ${daEmpresa(d.empresa)}`,
    partes: [
      `${ola(d.nome)} O pacote de ${mesComAno(d.mes).toLowerCase()} está na sua página: ${d.partes}.`,
      ...(d.semLigar ? [`Ainda não vai pelo Regem: ${d.semLigar}.`] : []),
      `${comoAbre(d)} Depois de conferir, toque em "Recebi".`,
    ],
    botao: { rotulo: `Abrir ${mesEscrito(d.mes)}`, url: d.url },
    pe: SO_PELA_PAGINA,
  });
/** "Mandar outro": o anterior já não abre. */
export const emailDeOutroLink = (d: ParaAbrir): Email =>
  emailPronto({
    assunto: `Link novo do pacote de ${mesEscrito(d.mes)} de ${daEmpresa(d.empresa)}`,
    partes: [`${ola(d.nome)} Aqui está o link novo do pacote de ${mesEscrito(d.mes)}. O anterior não abre mais.`, comoAbre(d)],
    botao: { rotulo: `Abrir ${mesEscrito(d.mes)}`, url: d.url },
    pe: SO_PELA_PAGINA,
  });
export const emailDaCorrecao = (d: ParaAbrir & { linhas: number }): Email =>
  emailPronto({
    assunto: `Correção do pacote de ${mesEscrito(d.mes)} de ${daEmpresa(d.empresa)}`,
    partes: [
      `${ola(d.nome)} ${quantos(d.linhas, 'linha mudou', 'linhas mudaram')} depois do envio de ${mesEscrito(d.mes)}. A página mostra o antes e o depois, e o resto está como você recebeu.`,
      `${comoAbre(d)} Depois de conferir, toque em "Recebi a correção".`,
    ],
    botao: { rotulo: 'Abrir a correção', url: d.url },
    pe: SO_PELA_PAGINA,
  });

/** O que a cobrança diz; na tela, o presidente pode mudar antes de mandar. O endereço vai no botão, nunca no texto. */
export const textoDaCobranca = (d: { nome: string; mes: string; desde: string; correcao: boolean }): string =>
  `${ola(d.nome)} ${d.correcao ? 'A correção' : 'O pacote'} de ${mesEscrito(d.mes)} está na sua página desde ${diaCurto(d.desde)}. ` +
  `Pode conferir e tocar em "${d.correcao ? 'Recebi a correção' : 'Recebi'}"? Se faltar algo, escreva por lá mesmo.`;
export const emailDaCobranca = (d: { empresa: string; mes: string; texto: string; url: string; valeAte: string; vale: boolean; hoje: string }): Email =>
  emailPronto({
    assunto: `Falta o seu "Recebi" de ${mesEscrito(d.mes)}: ${daEmpresa(d.empresa)}`,
    partes: [d.texto, d.vale ? `A página vale até ${diaEscrito(d.valeAte, d.hoje)}.` : 'O link venceu. Abra a página e toque em "Pedir outro link".'],
    botao: { rotulo: 'Abrir a página', url: d.url },
    pe: SO_PELA_PAGINA,
  });

// ─── O papel avulso ─────────────────────────────────────────────────────────────────────────────────────────────────

// O e-mail passa por muitas mãos: ele diz de que loja o papel veio e até quando resolver, e nunca do que ele fala. Isso, só a página aberta diz.

/** `tratamento`: como chamar quem não é do escritório do contador, inteiro ("Dr. Reis", "Reis Advogados"). */
export type ParaOPapel = { nome: string; tratamento?: string; empresa: string; url: string; final: string; valeAte: string; ate: string | null; hoje: string };
const SEM_RESPOSTA = 'Este e-mail é automático e não recebe resposta. Para falar com a loja, use o telefone que você já tem.';
const aEmpresa = (nome: string): string => comMaiuscula(daEmpresa(nome));
const olaDoPapel = (d: Pick<ParaOPapel, 'nome' | 'tratamento'>): string => (d.tratamento ? `Olá, ${deFora(d.tratamento, 80).replace(/\.+$/, '')}.` : ola(d.nome));
/** " Ele precisa ser resolvido até quarta, 06/01." Vazio: o papel não tem prazo. */
const prazoDoPapel = (d: Pick<ParaOPapel, 'ate' | 'hoje'>): string =>
  !d.ate ? '' : d.ate === d.hoje ? ' Ele precisa ser resolvido hoje.' : d.ate > d.hoje ? ` Ele precisa ser resolvido até ${diaEscrito(d.ate, d.hoje)}.` : ` O prazo dele era ${diaEscrito(d.ate, d.hoje)}.`;

/** `outro`: já foi um link deste papel, que parou quando este saiu. */
export const emailDoPapel = (d: ParaOPapel & { outro: boolean }): Email =>
  emailPronto({
    assunto: `${aEmpresa(d.empresa)} mandou um papel${d.ate ? ' com prazo' : ''}`,
    partes: [
      `${olaDoPapel(d)} ${aEmpresa(d.empresa)} mandou um papel para você.${prazoDoPapel(d)}`,
      ...(d.outro ? ['Este link vale no lugar do anterior, que não abre mais.'] : []),
      `${comoAbre(d)} Depois de ler, toque em "Recebi".`,
    ],
    botao: { rotulo: 'Abrir o papel', url: d.url },
    pe: SEM_RESPOSTA,
  });
/** A loja ainda espera a resposta. `mandadoEm`: quando o papel foi. */
export const emailDoLembrete = (d: ParaOPapel & { mandadoEm: Date; vale: boolean }): Email =>
  emailPronto({
    assunto: `${aEmpresa(d.empresa)} espera a sua resposta${d.ate === d.hoje ? ', e o prazo é hoje' : ''}`,
    partes: [
      `${olaDoPapel(d)} ${aEmpresa(d.empresa)} ainda espera a sua resposta sobre o papel que mandou em ${quandoFoi(d.mandadoEm, d.hoje)}.${prazoDoPapel(d)}`,
      d.vale ? `A página vale até ${diaEscrito(d.valeAte, d.hoje)}.` : 'O link venceu. Abra a página e toque em "Pedir outro link".',
    ],
    botao: { rotulo: 'Abrir o papel', url: d.url },
    pe: SEM_RESPOSTA,
  });
/** A loja mandou por engano e desfez. Quem já tinha feito alguma coisa precisa saber. */
export const emailDoPapelCancelado = (d: Pick<ParaOPapel, 'nome' | 'tratamento' | 'empresa' | 'hoje'> & { mandadoEm: Date }): Email =>
  emailPronto({
    assunto: `${aEmpresa(d.empresa)} cancelou o papel que mandou`,
    partes: [
      `${olaDoPapel(d)} ${aEmpresa(d.empresa)} cancelou o papel que mandou a você em ${quandoFoi(d.mandadoEm, d.hoje)}. O link dele não abre mais.`,
      'Se você já tinha feito alguma coisa com ele, fale com a loja pelo telefone que você já tem.',
    ],
    pe: SEM_RESPOSTA,
  });

// ─── O código que abre a página ──────────────────────────────────────────────────────────────────────────────────────────

export const MINUTOS_DO_CODIGO = 10;
export const whatsappDoCodigo = (d: { empresa: string; mes: string; codigo: string }): string =>
  oCodigoAbre(d.codigo, `o pacote de ${mesEscrito(d.mes)} de ${daEmpresa(d.empresa)}`);
export const whatsappDoCodigoDoPapel = (d: { empresa: string; codigo: string }): string => oCodigoAbre(d.codigo, `o papel que ${daEmpresa(d.empresa)} mandou`);
const oCodigoAbre = (codigo: string, oQue: string): string =>
  `${codigo} é o código para abrir ${oQue}. Ele vale por ${MINUTOS_DO_CODIGO} minutos. Se não foi você que pediu, ignore: a página não abre sem ele.`;
