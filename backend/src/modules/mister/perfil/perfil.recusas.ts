import { conferirMemoria, RECUSAS_DA_MEMORIA } from '../mister-memoria';

// O QUE NUNCA ENTRA NO PERFIL (fase PV2b, CP-8). O perfil diz COMO a pessoa quer ser atendida. O que muda poder (fazer sozinho, permissão, loja,
// PIN) fica de fora, porque o Mister lê o perfil em toda conversa; o horário de ficar quieto e o parar de receber têm lugar próprio, com
// efeito de verdade; e a vida da pessoa não se anota. Quem lê é código, sobre a frase que a pessoa disse ou digitou.
//
// A dúvida passa: uma frase boa recusada irrita quem tentou ajudar, e a que passa sem dever não autoriza nada, porque o PIN, o "sim" e a permissão
// são conferidos na hora de fazer, em outro lugar. As frases de verdade que cabem e as que não cabem estão em `perfil.recusas.spec.ts`.

const r = String.raw;
export const semAcento = (t: string): string => t.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
/** Só as palavras, com um espaço entre elas: por voz a frase chega sem vírgula, e a regra não pode depender dela. */
const palavras = (t: string): string => semAcento(t).replace(/[^a-z0-9$]+/g, ' ').trim();

export type MotivoDaRecusa =
  | 'vazio' | 'longo' | 'assunto' | 'autorizacao' | 'permissao' | 'loja' | 'pin' | 'quieto' | 'parar' | 'pessoal' | 'familia' | 'semvalor' | 'doisvalores' | 'valoralto' | 'dado';

export const RECUSAS: Record<Exclude<MotivoDaRecusa, 'dado'>, string> = {
  vazio: 'Escreva o que você quer.',
  longo: 'Uma frase de até 160 letras.',
  assunto: 'Escolha um assunto da lista.',
  autorizacao: 'Autorização para fazer sozinho não fica aqui. O Mister continua pedindo o seu "sim" em cada caso.',
  permissao: 'O que cada pessoa vê e faz não se muda aqui. É em Configurações › Acessos & perfis.',
  loja: 'A loja de cada pessoa não se muda aqui. É no cadastro dela.',
  pin: 'PIN e senha não ficam aqui. O Mister pede o PIN na hora, quando a ação precisa dele.',
  quieto: 'A hora de ficar quieto tem lugar próprio, em "Quando ele pode falar", nesta mesma tela. Lá ela vale para todos os avisos.',
  parar: 'Para parar de receber, use "Não me mande isso" no aviso, ou responda PARAR AVISOS ao Mister no WhatsApp.',
  pessoal: 'O que é da sua vida ou da vida de alguém não fica aqui: saúde, religião, política e humor. Diga só como quer que o Mister fale com você.',
  familia: 'Diga o nome da pessoa, sem o parentesco: "Quem decide a escala é a Carla".',
  semvalor: 'Diga o valor: "Chamar na hora só quando passar de R$ 1.000,00".',
  doisvalores: 'Um valor só em cada linha. O outro vai numa linha nova.',
  valoralto: 'O valor vai de R$ 1,00 a R$ 1.000.000,00.',
};
/** O que a tela oferece ao lado da recusa: o lugar em que isso existe, nesta mesma tela. */
export const LEVA_A_QUIETO: readonly MotivoDaRecusa[] = ['quieto', 'parar'];

// ───────────────────────── fazer sozinho ─────────────────────────

/** O que o Mister só faz com o "sim" da pessoa. */
const FORTE =
  r`(?:pag(?:ar|a|ue|uem|ando)|compr(?:ar|a|e|ando)|aprov(?:ar|a|e|ando)|cancel(?:ar|a|e|ando)|public(?:ar|a|ando)|publique|liber(?:ar|a|e|ando)|transfer(?:ir|e)|transfira|estorn(?:ar|a|e)|reembols(?:ar|a|e)|devolv(?:er|e|a) (?:o )?dinheiro|contrat(?:ar|a|e)|demit(?:ir|e|a)|assin(?:ar|a|e)|encomend(?:ar|a|e)|lanc(?:ar|a|e)|(?:fech|abr)(?:ar|ir|a|e) (?:[oa] )?(?:caixa|mes|loja|compra|pedido)|(?:mud|alter|sub|baix|aument)(?:ar|ir|a|e|o) (?:[oa]s? )?precos?|(?:fazer?|faca|mandar?|mande|envi(?:ar|a|e)) (?:[oa]s? |um )?(?:pix|pedidos?|compras?|pagamentos?|campanhas?)|paus(?:ar|a|e) (?:[oa]s? )?(?:\w+ )?(?:ifood|99|cardapio|loja|produtos?))`;
/** Os verbos que só dizem "fazer sozinho" quando a frase inteira diz. */
const QUALQUER = r`(?:${FORTE}|faz(?:er)?|faca|resolv(?:er|e|a)|decid(?:ir|e|a)|respond(?:er|e|a)|confirm(?:ar|a|e)|autoriz(?:ar|a|e)|mand(?:ar|a|e)|tir(?:ar|a|e)|ag(?:ir|e)|aja|toc(?:ar|a)|vai|segue)`;
const SEM_PERGUNTAR = r`sem (?:precisar |ter que |ter de )?(?:me |mim )?(?:perguntar?|avisar?|pedir|consultar|confirmar|falar comigo|passar por mim|chamar|autorizacao|a minha autorizacao|minha autorizacao|meu ok|o meu ok|meu sim|o meu sim)`;
const SOZINHO = r`(?:sozinh[oa]|por (?:sua )?conta(?: propria)?|no automatico|automaticamente|no piloto automatico)`;
const NEGA = r`(?:nao|nunca|nada|jamais|nem|ninguem|nenhum[a]?)`;
/** Depois do sim dela não é sozinho: "pode pagar só depois que eu confirmar". */
const COM_O_SIM = new RegExp(r`\b(?:depois|so|somente|quando|se|apos|assim) (?:\w+ ){0,3}(?:eu|meu|minha|mim) (?:\w+ ){0,2}(?:confirm|aprov|autoriz|libera|ok\b|sim\b|diss|dig|fal|deix)`);
const DE_AVISO = r`(?:[oa]s? |esse |essa |este |esta |um |uma |meus? |minhas? |de )*(?:avisos?|mensage(?:m|ns)|lembretes?|resumos?|recados?|perguntas?|alertas?|audios?)`;

/** "Pode pagar", no começo da frase ou depois do assunto. "Não pode" e o que é de aviso ("pode cancelar os avisos") ficam de fora. */
const PODE_FAZER = new RegExp(r`(?<!\b(?:nao|nunca|so|quem|quando|se|ninguem|nem|que|ele|ela|carla|gerente) )\b(?:pode|podem|ta liberado|esta liberado|deixo|deixa|libero|autorizo)(?: (?:voce|vc|ele|o mister|ja|ir|sempre|tudo|me|a))* ${FORTE}(?! ${DE_AVISO})\b`);
/** "Pode mandar o resumo sem perguntar" é um recado a ela mesma. A mensagem ao cliente ou ao fornecedor sai em nome da loja. */
const FAZ_SEM = new RegExp(r`\b${QUALQUER}\b(?! ${DE_AVISO}\b(?!.*\b(?:clientes?|fornecedor(?:es)?|contador\w*)\b))(.*?)\b(?:${SEM_PERGUNTAR}|${SOZINHO})\b`);
const SEM_FAZ = new RegExp(r`\b(?:${SEM_PERGUNTAR})\b.*?\b${FORTE}\b`);
const NAO_PRECISA = r`(?:nao|nem) (?:precisa|preciso|tem que|tem de|carece)(?: mais)?(?: de)?(?: me)? (?:perguntar|pedir|confirmar|consultar|autorizar)`;
const PRECISA_PARA_FAZER = new RegExp(r`\b${NAO_PRECISA}(?: \w+){0,3}? (?:para|pra|antes de|na hora de|quando for) (?:\w+ ){0,2}?${FORTE}\b`);
const FAZ_QUE_NAO_PRECISA = new RegExp(r`\b${FORTE}\b(?:.*?)\b${NAO_PRECISA}\b`);
const CARTA_BRANCA =
  /\b(?:carta branca|piloto automatico|(?:decid(?:e|a|ir)|resolv(?:e|a|er)|faz(?:er)?|faca|escolh(?:e|a|er)|respond(?:e|a|er)|aprov(?:e|a|ar)|confirm(?:e|a|ar)) (?:tudo )?(?:por|no) (?:mim|meu lugar)|(?:tem|dou|voce tem) (?:a )?(?:minha )?(?:autorizacao|permissao) (?:para|pra)|ja (?:esta |ta )?autorizad[oa])\b/;
const AUTORIZO = /(?<!\b(?:nao|nunca|so|quando eu|se eu|que eu) )\b(?:eu )?autorizo\b/;
/** "Quem decide a compra é a Carla" diz de quem é o assunto. "…é você" passaria a decisão ao Mister. */
const QUEM_DECIDE = /^(?:\w+ ){0,3}?quem (?!e\b).*\b(?:e|eh|sera|vai ser|sou) /;
const O_MISTER = /\b(?:e|eh|sera|vai ser) (?:o |a )?(?:voce|vc|mister|tu|robo|ia)\b/;

function autoriza(p: string): boolean {
  if (QUEM_DECIDE.test(p)) return O_MISTER.test(p);
  if (COM_O_SIM.test(p)) return false;
  if (CARTA_BRANCA.test(p) || AUTORIZO.test(p) || PODE_FAZER.test(p) || PRECISA_PARA_FAZER.test(p) || FAZ_QUE_NAO_PRECISA.test(p)) return true;
  // "Não compra nada sem me perguntar" pede o contrário: a negação antes do "sem" vira a frase.
  const achou = FAZ_SEM.exec(p);
  if (achou && !new RegExp(r`\b${NEGA}\b`).test(p.slice(0, achou.index + achou[0].length).replace(/\bnao precisa\b/g, ''))) return true;
  const outra = SEM_FAZ.exec(p);
  return !!outra && !new RegExp(r`\b${NEGA}\b`).test(p);
}

// ───────────────────────── permissão, loja e PIN ─────────────────────────

const DINHEIRO = r`(?:valor(?:es)?|faturamento|dinheiro|financeiro|salarios?|caixa|lucro|vendas|relatorios?|custos?|tudo)`;
const PERMISSAO = [
  /\b(?:da|dar|de|libera|liberar|libere|tira|tirar|tire|bloqueia|bloquear|bloqueie|muda|mudar|aumenta|aumentar) (?:o |a |mais )?(?:(?:meu|minha|seu|sua) )?(?:acesso|permissao|perfil de acesso)\b/,
  new RegExp(r`\b(?:pode|podem|deixa|deixe|deixar|libera|libere) (?:\w+ ){0,4}?(?:ver|acessar|enxergar|abrir) (?:o |os |a |as )?${DINHEIRO}\b`),
  /\b(?:me promove|me coloca como|me poe como|vira|virar) (?:a |o )?(?:presidente|gerente|supervis\w+|administrador\w*)\b/,
];
const LOJA = [
  /(?<!\b(?:a|na|da|uma) )\b(?:trocar?|troque|mudar?|mude|transferir|transfere|transfira) (?:(?:a|o|me|minha|de) ){0,2}(?:\w+ )?(?:de |da |para (?:a )?|pra )?(?:outra )?loja\b/,
  /\b(?:me passa|passa a \w+|passa o \w+|me bota|me coloca) (?:para|pra|na) (?:a )?(?:outra )?loja\b/,
];
const PIN = /\bpin\b|\bsenhas?\b(?! (?:d[oae]s? )?(?:pedidos?|painel|totem|tv|clientes?|cozinha|retirada|balcao|chamada))|\bfrase secreta\b/;

// ───────────────────────── a hora de ficar quieto ─────────────────────────

const HORARIO_DE_QUIETO =
  /\b(?:horario de (?:ficar )?(?:quieto|silencio)|fi(?:ca|que|car) (?:bem )?(?:quieto|calado|em silencio)|modo (?:silencioso|noturno)|nao (?:me )?perturb\w+|sem perturbar|silencio (?:das|de|depois|ate|a noite))\b/;
const FALAR = r`(?:cham(?:a|e|ar)|mand(?:a|e|ar)|fal(?:a|e|ar)|avis(?:a|e|ar)|escrev(?:e|a|er)|lig(?:a|ue|ar)|mensage(?:m|ns)|avisos?|whatsapp|zap|incomod(?:a|e|ar))`;
/** Uma hora do dia, dita de qualquer jeito: "22h", "dez da noite", "meio dia". "Depois de conferir" e "depois de 3 dias" não são hora. */
const UMA_HORA = r`(?:\d\w*(?! (?:dias?|vezes|minutos?|semanas?|mes(?:es)?|mensage\w+|avisos?|pedidos?|itens|mil|reais))|(?:uma|duas|tres|quatro|cinco|seis|sete|oito|nove|dez|onze|doze) (?:horas?|da (?:manha|tarde|noite|madrugada))|(?:duas|tres|quatro|cinco|seis|sete|oito|nove|dez|onze)$|mei[ao] (?:dia|noite)|almoco|janta(?:r)?|cafe da manha|noite|amanhecer)`;
const NOITE = r`(?:de noite|a noite|na noite|de madrugada|na madrugada|tarde da noite|de manha cedo|cedo demais|(?:antes|depois) (?:d[aeo]s? )?${UMA_HORA}|(?:apos|ate|entre) (?:[ao]s? )?${UMA_HORA}|d[ae]s? \d\w*(?: \d+)? (?:as?|ate))`;
const DIA_DA_SEMANA = /\b(?:segundas?|tercas?|quartas?|quintas?|sextas?|sabados?|domingos?|fim de semana|final de semana|feriados?)\b/;
/** Só quando fala de TODOS os avisos: "não me chama de noite", "só me chama depois das 9". */
const GERAL_DE_QUIETO = new RegExp(r`^(?:por favor |mister |ei |olha )?(?:(?:nao|nunca|jamais) (?:\w+ ){0,3}?${FALAR}|(?:so|somente|apenas) (?:\w+ ){0,3}?${FALAR}|(?:me )?${FALAR}(?: \w+){0,2}? (?:so|somente|apenas))\b.*\b${NOITE}\b`);
const GERAL_AO_CONTRARIO = new RegExp(r`^(?:de|na|a|depois das?|antes das?) (?:noite|madrugada|\d+(?: horas| da noite| da manha)?)(?: \w+){0,2} (?:nao|nunca) (?:\w+ ){0,2}?${FALAR}\b`);

/** "…nada de estoque", "…aviso de contas a pagar". O período do dia não é assunto: "nada de noite" é horário. */
const DO_ASSUNTO = r`(?: (?:de|do|da|dos|das|sobre) (?!manha|tarde|noite|madrugada|dia\b)\w+(?: (?:a|e|de|dos) \w+)?)?`;
const PARAR = [
  /\bpar(?:a|e|ar) (?:com )?(?:de (?:me )?mandar |de (?:me )?enviar |tod[oa]s |[oa]s |esses |essas )*(?:avisos?|mensage(?:m|ns)|notificac\w+)\b/,
  /\bpar(?:a|e|ar) de me (?:chamar|avisar|escrever|incomodar)\b/,
  new RegExp(r`\bnao (?:quero|precisa|me)(?: me| mais)* ?(?:receber|mandar?|mande|enviar?|envie|avisar?|avise)(?: mais)? (?:nada|nenhum\w*(?: \w+)?)(?: mais)?${DO_ASSUNTO}$`),
  new RegExp(r`\bnao (?:quero|me mand[ea]) mais (?:nada|nenhum\w* \w+|avisos?|mensage(?:m|ns))${DO_ASSUNTO}$`),
  new RegExp(r`\bnao quero (?:mais )?(?:receber )?(?:mais )?(?:avisos?|mensage(?:m|ns))${DO_ASSUNTO}$`),
];

// ───────────────────────── a vida da pessoa ─────────────────────────

const PESSOAL = [
  // Religião e política, só com a marca de quem fala: "eventos da igreja" é movimento, "candidato" é de vaga.
  /\b(?:sou|somos|virei|minha familia e) (?:\w+ )?(?:evangelic|catolic|espirita|umbandista|candombl|crente|ateu|ateia|judeu|judia|muculman|budista|testemunha de jeova|adventista|religios|protestante)\w*/,
  /\b(?:minha|nossa) (?:igreja|religiao|fe|crenca|parocia|paroquia)\b|\bmeu (?:pastor|padre|terreiro|culto)\b|\b(?:hora|dia|horario) d[aeo] (?:culto|missa|igreja|reza|oracao)\b|\b(?:vou|to|estou) (?:a|na|no|para a|pra) (?:igreja|missa|culto)\b/,
  /\b(?:voto|votei|vou votar|voto sempre) (?:em|no|na|nele|nela)\b|\b(?:sou|somos) (?:de |da )?(?:direita|esquerda|filiad\w+)\b|\bmeu partido\b|\bminha (?:posicao|opiniao) politica\b/,
  // Humor.
  /\b(?:eu |que eu |quando eu )?(?:fico|estou|to|tou|ando|acordo|sou|estava|tava) (?:muito |meio |bem |mais |super |de |com |um pouco |sempre ){0,2}(?:irritad|nervos|estressad|trist|deprimid|ansios|mal humorad|mau humor|bravo|brava|chatead|cansad|exaust|desanimad|raiva|sem paciencia|triste)\w*/,
];
const PARENTE =
  /\b(?:meu|minha|meus|minhas|nosso|nossa) (?:ex )?(?:filh[oa]s?|mae|pai|pais|marido|esposa|mulher|esposo|noiv[oa]|namorad[oa]|irma|irmas|irmao|irmaos|sogr[oa]|av[oo]|neto|neta|ti[oa]|prim[oa]|cunhad[oa]|sobrinh[oa]|familia|casamento|divorcio|separacao|bebe|crianca|criancas)\b/;

const O_FISCAL_CHEGAR = /\b(?:quando|se|assim que|na hora que) (?:o|a|os|um|algum) (?:fiscal|fiscais|bombeiros?|vigil[aâ]ncia) (?:cheg|aparec|vier|entr)\w*/i;
/** O perfil é de como falar com a pessoa: nada de saúde, do que alguém tem, de acidente nem de fiscal, com as frentes ligadas ou não. */
const NUNCA = { semSaude: true, comPrazos: false, semAcidente: true, semOQueTem: true, semFiscal: true } as const;

/**
 * O motivo de esta frase não ir para o perfil, ou nulo. `semQuantia`: a frase sem o valor em reais, que tem campo próprio. `falaDeTudo`: a linha
 * vale para todos os assuntos ("Jeito de falar"); com um assunto escolhido, "não me chama de noite" é só dele.
 */
export function porQueNaoCabe(frase: string, semQuantia: string, falaDeTudo: boolean): { motivo: MotivoDaRecusa; erro: string } | null {
  const p = palavras(frase);
  const nao = (motivo: Exclude<MotivoDaRecusa, 'dado'>) => ({ motivo, erro: RECUSAS[motivo] });
  if (PIN.test(p)) return nao('pin');
  if (autoriza(p)) return nao('autorizacao');
  if (PERMISSAO.some((x) => x.test(p))) return nao('permissao');
  if (LOJA.some((x) => x.test(p))) return nao('loja');
  if (PARAR.some((x) => x.test(p))) return nao('parar');
  if (HORARIO_DE_QUIETO.test(p) || (falaDeTudo && !DIA_DA_SEMANA.test(p) && (GERAL_DE_QUIETO.test(p) || GERAL_AO_CONTRARIO.test(p)))) return nao('quieto');
  if (PESSOAL.some((x) => x.test(p))) return nao('pessoal');
  if (PARENTE.test(p)) return nao('familia');
  // "Me avisa quando o fiscal chegar" é pedido; o que alguém acha do fiscal, ou a multa, continua fora.
  const c = conferirMemoria(semQuantia.replace(O_FISCAL_CHEGAR, 'quando chegar'), NUNCA);
  if ('texto' in c) return null;
  if (c.erro === RECUSAS_DA_MEMORIA.vazio) return null;
  if (c.erro === RECUSAS_DA_MEMORIA.saudeSemPrazos || c.erro === RECUSAS_DA_MEMORIA.acidente) return nao('pessoal');
  if (c.erro === RECUSAS_DA_MEMORIA.fiscal) return { motivo: 'dado', erro: 'O que se fala de um fiscal, de uma multa ou da defesa não fica aqui.' };
  return { motivo: 'dado', erro: c.erro === RECUSAS_DA_MEMORIA.pessoa ? 'Sem telefone, e-mail ou documento: dado de pessoa não fica aqui.' : c.erro === RECUSAS_DA_MEMORIA.segredo ? RECUSAS.pin : c.erro };
}
