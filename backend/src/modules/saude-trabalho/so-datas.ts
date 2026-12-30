// SÓ DATAS: o que nunca entra na saúde e segurança. Nenhum lugar daqui guarda o motivo de um afastamento, o que um exame mostrou, remédio,
// gravidez ou deficiência. Quase nada é digitado: o dia, uma escolha e o número do certificado. O que é texto (quem ensinou, o nome de uma
// peça, a ficha de um acidente) passa por aqui antes de ser gravado, e `so-datas.spec.ts` passa pela mesma lista os textos, as colunas, os
// corpos, as respostas e a trilha da Auditoria.
//
// A palavra que também fala de COISA só conta quando fala de gente: "a faca estava cega", "o laudo da instalação elétrica", "uma depressão no
// piso" e "luva cirúrgica" cabem. O nome do lugar também ("Hospital do Câncer"): não é o que a pessoa tem. Na dúvida a palavra conta, e quem
// escreveu vê qual foi e diz de outro jeito.

const simples = (t: string): string => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

// ─── De que a palavra fala ───────────────────────────────────────────────────

const r = String.raw;
/** O espaço entre duas palavras, sem mudar de linha. */
const E = r`[^\S\n]+`;
/** Até tantas palavras no meio. */
const ATE = (n: number): string => r`(?:[\w-]+${E}){0,${n}}`;

const GENTE = r`(?:el[ea]s?|eu|voce|quem|alguem|gente|pessoas?|colegas?|clientes?|homem|mulher(?:es)?|moc[oa]s?|rapaz|menin[oa]s?|senhora?s?|criancas?|idos[oa]s?|funcionari[oa]s?|ajudantes?|auxiliar|cozinheir[oa]s?|chapeir[oa]|garcom|garconete|atendentes?|entregadora?|motoboys?|motoqueir[oa]|gerentes?|don[oa]|chefe|irmao?|filh[oa]|mae|pai|marido|espos[oa]|amig[oa]s?|vizinh[oa]|passageir[oa]|vitima)`;
const LIGA = r`(?:(?:que|e|era|eh|foi|esta|estava|ta|ficou|tem|tinha|com|sem|sofre|uma?|alguma?|de|quase|meio|muito|bem|ja|nasceu)${E}){0,5}`;
/** Logo antes, uma pessoa: "o colega cego", "a moça que é cega", "ela ficou cega", "caiu e ficou cega". Em "a faca da moça está cega", não. */
const DE_GENTE = r`(?:\b${GENTE},?${E}(?:que${E}${LIGA})?|(?<!\bd[aeo]s?${E})\b${GENTE}${E}${LIGA}|\be${E}(?:e|era|tem|tinha|ficou|nasceu|sofre)${E}${LIGA})`;

/** Antes dela vem a coisa de que ela fala, com até tantas palavras no meio e na mesma frase: "a faca que ela usava estava cega". */
const antes = (coisas: string, longe: number): string =>
  r`(?<=\b(?:${coisas})(?:${E}${ATE(longe)}|[^\S\n]*[,(][^\S\n]*(?:que${E}${ATE(4)})?))(?<!${DE_GENTE})`;
/** Depois dela: "laudo da coifa", "depressão no piso". */
const depois = (coisas: string): string => r`(?=[\w-]+${E}(?:${coisas}))`;

/** Uma palavra das duas: conta, a não ser que se veja de que coisa ela fala. O que vai em `sempre` é de gente de qualquer jeito. */
const dasDuas = (palavra: string, coisa: readonly string[], sempre: readonly string[] = []): RegExp =>
  new RegExp(r`\b(?=(?:${palavra})\b)(?:${[...sempre, `(?!${coisa.join('|')})`].join('|')})\w+`, 'g');

const PREPOSICAO = r`(?:n[oa]s?|d[aeo]s?|em|para|pra|sobre|contra)`;
/** O que se confere, conserta ou limpa numa loja. */
const DA_LOJA = r`(?:(?:instalac|fiac|tubulac|ventilac|exaust|refrigerac|iluminac|sinalizac|manutenc|inspec|vistori|limpez|higieniz|dedetiz|aterrament|estrutur|equipament|aparelh|maquin|predi|bombeir|brigad|incendi|ergonom|insalubr|periculos|estanqueid|potabil|calibrac|conformid|treinament|extintor|elevador|marquise|fachad|telhad|geladeir|fritadeir|compressor|disjuntor)\w*|eletric(?:[oa]s?|idade)|luz|gas|ruido|coifas?|rede|riscos?|agua|esgoto|freezers?|fornos?|fogao|moedor|fatiador|camara|motor|motos?|freios?|avcb|ltcat|pgr)\b`;
const DO_PISO = r`(?:piso|chao|calcada|rampa|asfalto|degrau|solo|cimento|concreto)s?\b`;
const DA_RUA = r`(?:rua|terreno|patio|garagem|pista|estrada|avenida|corredor)\b`;
const DA_OBRA = r`(?:${DA_LOJA}|${DO_PISO}|(?:vedac|protec|drenage|escoament|sistema|acesso|espaco|organizac|comunicac|orientac|supervis|corrima|escada|aderenc|visibilid|lampada)\w*|ralo\b)`;
/** O papel de uma coisa: "laudo elétrico", "atestado dos bombeiros". */
const DE_COISA = depois(r`(?:(?:tecnic[oa]|anual|nov[oa]|ultim[oa]|completo|a|o|e|${PREPOSICAO})${E}){0,4}${DA_LOJA}|pel[oa]${E}(?:tecnic|fabricant|inmetro)`);
const DO_CONSULTORIO = depois(r`${ATE(2)}(?:medic|doutor|dra?\b|hospital|upa\b|clinic|exame|raio-?x|tomograf|ressonanc|ortoped|perici|del[ae]\b)`);
const DO_CORPO = depois(r`(?:visua|fisic|auditiv|menta|intelectua|motor|cognitiv|multipl)`);
/** O que tem pressão numa cozinha. */
const COM_PRESSAO = r`(?:gas|agua|vapor|ar|oleo|panela|caldeira|cafeteira|botija?o|botijoes|mangueira|cano|torneira|valvula|registro|compressor|bomba|lavadora|jato|maquina|pneu|rede)s?`;
const DO_OLHO = depois(r`d[aeo]s?${E}(?:uma?${E})?(?:olho|vista|nascenc)`);

// ─── As palavras ─────────────────────────────────────────────────────────────

/** Cada uma começa numa palavra: "antialérgica" e "Cid", que é nome de gente, não são o que se procura. */
const DE_SAUDE: readonly RegExp[] = [
  // Gravidez e o que vem com ela. Abortar a entrega, não.
  /\b(?:gravid(?!ade)|gestant|gestac|puerper|amament|lactant)\w*/g,
  dasDuas(r`abort\w*`, [depois(r`(?:[ao]s?${E})?(?:entrega|pedido|corrida|rota|viagem|ciclo|limpeza|operac|preparo|tarefa)`)]),
  // Deficiência. Cega também é a faca; surdo, o barulho; deficiente, a luz.
  /\b(?:cadeirant|autis|cegueir|surdez)\w*|\bpcds?\b/g,
  dasDuas(r`cegas?`, [antes(r`(?:faca|faquinha|lamina|tesoura|navalha|serra|machadinha)s?`, 14), antes(r`(?:contagem|conferencia|compra|prova|curva|esquina|parede|porta|janela|as)`, 0)], [DO_OLHO]),
  dasDuas(r`cegos?`, [antes(r`(?:cutelo|disco|facao|fatiador|cortador|descascador|ralador|abridor|estilete|canivete|corte|fio)s?`, 14), antes(r`(?:ponto|canto|furo|voo|(?:n?um|o|esse|este|aquele|do)${E}no)s?`, 0)], [DO_OLHO]),
  dasDuas(r`surd[oa]s?`, [antes(r`(?:barulho|som|ruido|pancada|baque|estalo|estrondo|estampido|batida|golpe)s?`, 1)]),
  dasDuas(r`deficientes?`, [antes(DA_OBRA, 10)], [DO_CORPO]),
  dasDuas(r`deficiencias?`, [depois(PREPOSICAO + E + ATE(2) + DA_OBRA) + `(?<!${DE_GENTE})`, antes(r`${DA_OBRA}${E}(?:tem|tinha|teve|com|apresent\w*|mostr\w*)`, 1)], [DO_CORPO]),
  // O código da doença: "CID M54", "M54.5". Em "o Cid e 20 clientes" é gente.
  /\bcid[\s.:-]*(?:10\b[\s.:-]*)?(?:[a-z]\d{2}|[b-df-np-z]\s\d{2})(?:\.\d)?|\b[a-z]\d{2}\.\d\b/g,
  // Doença, o nome de algumas e o jeito de falar delas. O freezer também tem diagnóstico, e a vacina é de todos.
  /\b(?:doenc|doente|enfermidad|patolog|sintoma|sequela)\w*/g,
  /\b(?:cancer|tumor|diabet|hipertens|epilep|depressiv|deprimid|ansiedad|burnout|hernia|lombalg|tendinit|[ei]nfart|fratur|alcoolis|labirintit|enxaquec)\w*|\b(?:hiv|aids|avc)\b/g,
  // A pressão dela. A do gás, a da água e a da panela, não.
  new RegExp(r`\b(?!${antes(COM_PRESSAO, 4)})pressao${E}(?:del[ae]${E})?(?:(?:e|esta|estava|ta|ficou|muito|meio|bem|mais)${E}){0,2}(?:alta|baixa)\b(?!${E}(?:d[aeo]s?|n[ao]s?)${E}${COM_PRESSAO})`, 'g'),
  dasDuas(r`diagnostic\w*`, [DE_COISA, depois(ATE(2) + r`(?:defeito|falha|vazamento|curto)`)], [DO_CONSULTORIO]),
  dasDuas(r`(?:hepatit|covid|dengue|tuberculos|febr)\w*`, [antes(r`(?:vacin\w*|mosquitos?|agentes?|focos?|cartaz|protocolos?|campanhas?|regras?|epoca|tempo)${E}${ATE(2)}(?:contra|d[aeo]|para|pra)|(?:combate|prevencao)${E}a`, 1)]),
  dasDuas(r`alergi\w*`, [r`(?<=\banti[ -])`]),
  // A do piso não é a de alguém, e o transtorno do salão cheio não tem nome de doença.
  dasDuas(r`depress(?:ao|oes)`, [
    depois(r`(?:(?:que|tem|ha|havia|tinha|existe|fica|perto|ao|lado|entre|${PREPOSICAO})${E}){1,4}${ATE(1)}(?:${DO_PISO}|${DA_RUA})`), antes(DO_PISO, 5), antes(r`(?:tropec\w*|pisou|pisar|pisando|escorreg\w*)`, 3),
  ]),
  new RegExp(r`\btranstornos?(?=${E}(?:d[aeo]s?${E})?(?:ansied|bipolar|menta|panico|depress|alimentar|obsess|compuls|humor|personalid|espectro|psic|psiq|sono\b|estress|stress|pos-?trauma|afetiv|deficit|atenc|hiperativ|aprendiz|neuro|emociona|conduta|desenvolv))`, 'g'),
  new RegExp(r`(?<=\b(?:tem|tinha|sofr\w+|portadora?|diagnosticad[oa]|${GENTE}${E}com)${E}(?:(?:uma?|algum|de|com)${E}){0,2})transtornos?\b(?!${E}(?:${PREPOSICAO}|com|por|pel[oa]s?)\b)`, 'g'),
  // "Luva cirúrgica" é o nome dela.
  /\bcirurgi(?:as?|ao|oes)\b/g,
  dasDuas(r`cirurgic[oa]s?`, [antes(r`(?:luva|mascara|touca|avental|aventais|jaleco|gorro|roupa|bota|prope|fita|aco|oculos|pinca)s?`, 3)], [r`(?<=\b(?:sala|centro|mesa|intervencao|procedimento|equipe|ferida|cicatriz|corte|ponto)s?${E})`]),
  // Remédio. O de barata não é, nem o ar comprimido.
  /\b(?:medicament|medicac|antibiotic|insulin|quimioterap|psiquiatr|analgesic|anti[ -]?inflamatori)\w*/g,
  /\b(?:dipiron|paracetamol|ibuprofen|nimesulid|diclofenac|cetoprofen|tramadol|morfin|amoxicilin|cefalexin|azitromicin|novalgin|dorflex|buscopan|tylenol)\w*/g,
  dasDuas(r`remedi(?:o|os|nho|nhos)`, [depois(r`(?:${PREPOSICAO}|pr[ao]s?)${E}(?:(?:matar|espantar|controlar|combater)${E})?(?:[ao]s?${E})?(?:barat|rat[oa]|ratazan|inset|formig|mosc|mosquit|cupi|prag|pulg|aranh|escorpi|trac|pomb|lesm|mato\b|dedetiz)`)]),
  dasDuas(r`comprimid[oa]s?`, [antes(r`(?:ar|gas|gases|oxigenio|nitrogenio|papelao|papel|lixo)`, 0)]),
  dasDuas(r`calmantes?`, [antes(r`(?:cha|suco)`, 0)]),
];

/** O que só o médico diz, e o papel dele. Vale para a ficha de um acidente, onde se conta o que houve: "queimou a mão" cabe, o nome da lesão não. */
const DO_MEDICO: readonly RegExp[] = [
  dasDuas(r`atestad[oa]s?`, [DE_COISA], [DO_CONSULTORIO]),
  // O laudo que vence, ou que falta numa coisa, também é dela.
  dasDuas(
    r`laudos?`, [
      DE_COISA, depois(r`(?:${ATE(2)}(?:vencid|venceu|atrasad|em${E}dia\b)|tecnic[oa]s?\b|${ATE(1)}(?:${PREPOSICAO}|ao?|com${E}[oa])${E}(?:eletricista|engenh)|d[aeo]s?${E}(?:entregador(?:es)?${E}(?:de|com)${E})?motos?\b)`),
      r`(?<=\b${DA_LOJA}${E}(?:(?!e${E})[\w-]+${E}){0,5}(?:sem|com|tem|tinha|ter|falt\w+)${E}(?:(?:o|um|nenhum|novo)${E})?)`,
    ],
    [DO_CONSULTORIO],
  ),
  // O receituário da cozinha é o caderno das receitas.
  dasDuas(r`receituari\w*`, [depois(r`(?:padrao|d[aeo]s?)\b`), antes(r`segu\w*`, 2)], [DO_CONSULTORIO]),
  /\breceitou\b|\breceitas?\s+medic\w*|\bprescre\w*|\bcrm\b/g,
  // O que o exame mostrou. Que ele foi feito, e quando, cabe: normal também é o horário.
  new RegExp(r`\bexames?${E}${ATE(6)}(?:alterad|positiv|negativ|reprovad|(?<!\b(?:horario|hora|expediente|dia|turno|jornada|semana|escala)s?${E})(?:norma(?:l|is)|ruim|ruins))\w*|\breprovad[oa]s?${E}n[oa]s?${E}exames?\b`, 'g'),
  /\b(?:primeiro|segundo|terceiro|[123]\s?[oº°])\s+grau\b/g,
  /\b(?:luxac|entors|contus|concuss|traumatism|infecc|inflamac|amputac)\w*/g,
];
const DA_CULPA = /\bculp(?:a|as|ad[oa]s?|ou|ar|abilidade)\b/g;

// ─── Os lugares ──────────────────────────────────────────────────────────────

const NO_NOME = r`(?:${E}(?:d[aeo]s?|nacional|estadual|municipal|regional|geral|central|brasileir[oa]|especializad[oa]${E}em|integrad[oa]|medic[oa]|infantil|tratamento|atendimento|referencia|apoio|prevencao|combate|controle|pesquisas?|estudos?|reabilitacao|ortopedia|traumatologia|traumas?|olhos|coluna|vacinacao)(?:${E}(?:e|ao?))?){0,6}`;
const QUE_DA_NOME = r`(?:cancer|fratur|cirurgi|psiquiatr|diabet|hipertens|epileps|hepatit|tuberculos|aids|hiv|covid|dengue|hernia|alergi|infecc|transtorno|doenc|deficien|autis|surd|ceg|depress|ansiedad|avc|gestant|amament|alcool)\w*`;
const LUGARES: readonly RegExp[] = [
  new RegExp(r`\b(?:clinica|hospital|instituto|ambulatorio|policlinica|maternidade|fundacao|pronto[ -]socorro|pronto[ -]atendimento)${NO_NOME}${E}${QUE_DA_NOME}`, 'g'),
  // "Centro de Diabetes" é um lugar; "centro cirúrgico" conta o que fizeram com a pessoa.
  new RegExp(r`\b(?:centro|unidade|setor|ala|nucleo|associacao)${E}d[aeo]s?${NO_NOME}${E}${QUE_DA_NOME}`, 'g'),
  // Na loja: "a rampa para deficientes", "a vaga de gestante", "o banheiro PCD".
  new RegExp(r`\b(?:rampa|banheiro|sanitario|vaga|elevador|fila|caixa|assento|cadeira|mesa|lugar|acesso|porta|piso|cabine|estacionamento)s?${E}(?:(?:preferencia(?:l|is)|exclusiv[oa]s?|adaptad[oa]s?|reservad[oa]s?|especia(?:l|is)|tati(?:l|s))${E})?(?:(?:de|para|pra|dos|das|aos?)${E}(?:pessoas?${E}com${E})?(?:cadeirantes?|deficientes?|deficiencia|autistas?|gestantes?|surdos|cegos)\b(?:${E}(?:visua|fisic|auditiv)\w*)?|(?:(?:de|para|pra)${E})?pcds?\b)`, 'g'),
];

// ─── Achar ───────────────────────────────────────────────────────────────────

/** As palavras que o texto traz, na ordem dele e como a pessoa escreveu. */
function achar(texto: string, regras: readonly RegExp[]): string[] {
  const dito = texto.normalize('NFC');
  let lido = '';
  // De que letra do texto veio cada uma do lido: é o que devolve a palavra com o acento e a maiúscula dela.
  const veio: number[] = [];
  for (let i = 0; i < dito.length; i++)
    for (const c of simples(dito[i])) {
      lido += c;
      veio.push(i);
    }
  const semLugar = LUGARES.reduce((t, x) => t.replace(x, (m) => '·'.repeat(m.length)), lido);
  const achadas = regras.flatMap((x) => [...semLugar.matchAll(x)].map((m) => ({ de: m.index ?? 0, ate: (m.index ?? 0) + m[0].length })));
  const palavras = achadas.sort((a, b) => a.de - b.de).map((x) => dito.slice(veio[x.de], veio[x.ate - 1] + 1));
  return palavras.filter((p, i) => palavras.findIndex((x) => simples(x) === simples(p)) === i);
}

/** A palavra de saúde que o texto traz, como foi escrita, ou nula. */
export const falaDeSaude = (texto: string): string | null => achar(texto, DE_SAUDE)[0] ?? null;

/** O que também se diz da loja inteira: a alergia do cardápio, a fila das gestantes, o doce para diabéticos, para onde vai o atestado. */
const DE_TODOS = /^(?:alergi\w*|gestantes|gravidas|lactantes|cadeirantes|autistas|pcds|cegos|surdos|deficientes|diabeticos|hipertensos|doencas?|atestados?|laudos?)$/;
/** Num texto solto, como uma anotação da memória: diz o que alguém tem ou tomou, ou o que o médico disse? */
export const dizOQueAPessoaTem = (texto: string): boolean => achar(texto, [...DE_SAUDE, ...DO_MEDICO]).some((p) => !DE_TODOS.test(simples(p)));

export interface NaoCabe {
  /** Fala da saúde da pessoa, ou diz de quem foi a culpa. */
  porque: Array<'saude' | 'culpa'>;
  /** O que tirar, como a pessoa escreveu. Vai só na resposta para a tela: nunca na trilha nem no registro de erros. */
  palavras: string[];
}
/** Por que uma frase não cabe na ficha de um acidente, e quais são as palavras. Nula: cabe. */
export function naoCabeNaFicha(texto: string): NaoCabe | null {
  const saude = achar(texto, [...DE_SAUDE, ...DO_MEDICO]);
  const culpa = achar(texto, [DA_CULPA]);
  const porque: NaoCabe['porque'] = [];
  if (saude.length) porque.push('saude');
  if (culpa.length) porque.push('culpa');
  return porque.length ? { porque, palavras: [...saude, ...culpa] } : null;
}

/** Quem diz que alguém está apto é o médico, no papel dele. Aqui se repete só se o papel diz que pode ou não pode trabalhar na função. */
export const DIZ_QUEM_ESTA_APTO = /(?<!\p{L})(?:in)?apt[oa]s?(?!\p{L})/iu;
