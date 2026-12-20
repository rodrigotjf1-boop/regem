import { createHash } from 'node:crypto';
import type { AchadoDoVigia, VoltaDoVigia } from '../../dms/integracao-dms';
import { dataNoFuso, somarDias } from '../../common/data';

// OS OUTROS VIGIAS DO REGEM NA FILA DE ACHADOS DO HUB (AG4, fase 4): dependências, incidentes do servidor da loja, as provas do
// Mister e do atendente e o auditor dos agentes. Só contas: sem banco e sem rede. Cada um manda o retrato inteiro do que está
// aberto agora, e o hub fecha o que sumiu. É por isso que a regra só vai em `regras_conferidas` quando foi olhada por inteiro.
// O que NÃO vai, nunca: nome de loja, de pessoa ou de cliente, conversa e valor de venda. O servidor da loja vai pelas 8
// primeiras letras do código dele.

export const VIGIAS_DO_REGEM = ['dependencias', 'incidentes_da_loja', 'auditor', 'prova_mister', 'prova_atendente'] as const;
export type VigiaDoRegem = (typeof VIGIAS_DO_REGEM)[number];
export type VoltaPronta = Extract<VoltaDoVigia, { achados: AchadoDoVigia[] }>;

/** O hub aceita até 200 achados por volta. */
export const MAXIMO_POR_VOLTA = 200;

const cortar = (t: string, max: number) => (t.length <= max ? t : `${t.slice(0, max - 1).trimEnd()}…`);
const umaLinha = (t: string) => t.replace(/\s+/g, ' ').trim();
const br = (dia: string) => `${dia.slice(8, 10)}/${dia.slice(5, 7)}/${dia.slice(0, 4)}`;
/** O dia, em São Paulo, de um instante: "20/12/2026". */
const diaDe = (instante: string) => br(dataNoFuso(new Date(instante)));
const quantos = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

/** A volta no formato do hub. Passou do teto: vai o que cabe, e nenhuma regra conta como conferida (o resto não foi dito). */
export function voltaDe(vigia: VigiaDoRegem, regras: readonly string[], achados: AchadoDoVigia[]): VoltaPronta {
  const cabe = achados.length <= MAXIMO_POR_VOLTA;
  return {
    vigia,
    ...(cabe && regras.length ? { regras_conferidas: [...regras] } : {}),
    achados: achados.slice(0, MAXIMO_POR_VOLTA).map((a) => ({
      ...a,
      chave: cortar(a.chave, 120),
      titulo: cortar(umaLinha(a.titulo), 200),
      consequencia: cortar(umaLinha(a.consequencia), 600),
      ...(a.evidencia ? { evidencia: cortar(a.evidencia, 1000) } : {}),
      ...(a.prova_em ? { prova_em: cortar(a.prova_em, 300) } : {}),
      ...(a.conserto ? { conserto: cortar(umaLinha(a.conserto), 600) } : {}),
    })),
  };
}

/** O resumo da volta: igual ao da última entregue, não há novidade. A ordem em que o banco devolveu não conta. */
export function marcaDe(v: VoltaPronta): string {
  const achados = [...v.achados].sort((a, b) => (a.regra + a.chave < b.regra + b.chave ? -1 : 1));
  return createHash('sha256').update(JSON.stringify([v.vigia, v.regras_conferidas ?? null, achados])).digest('hex');
}

// ————————————————————————————————————————————————————————————————————————————— dependências (Console › Dependências; migs 423 e 579)

/** A fonte que não responde há mais que isto vira achado: antes, é oscilação. */
export const DIAS_SEM_LER_A_FONTE = 7;

export type Vencida = { item: string; nome: string; textos: string[] };
export type LeituraDaFonte = { fonte: string; nome: string; mudouEm: string | null; decidida: boolean; conferidaEm: string | null; lidaEm: string | null; falha: string | null };

export function voltaDasDependencias(vencidas: readonly Vencida[], leituras: readonly LeituraDaFonte[], agora: Date, onde: string): VoltaPronta {
  const prova_em = `Console do Regem, aba "Dependências": ${onde}`;
  const achados: AchadoDoVigia[] = vencidas.map((v) => ({
    regra: 'dependencia_vencida',
    chave: v.item,
    assunto: 'peca',
    // O Regem já manda um e-mail à Diretoria quando vence (mig 579): na fila ela é média, e não avisa de novo.
    gravidade: 'media',
    titulo: `${v.nome}: vencido ou perto de vencer`,
    consequencia: 'Depois do prazo, a versão deixa de receber correção, ou a integração para de responder.',
    evidencia: v.textos.length ? v.textos.map((t) => umaLinha(t)).join('\n') : 'A leitura da página oficial mostra o prazo vencido.',
    prova_em,
    conserto: 'Subir a versão ou renovar, pelo processo de sempre: PR, CI verde e merge.',
  }));
  for (const l of leituras) {
    if (l.mudouEm && !l.decidida)
      achados.push({
        regra: 'fonte_mudou',
        chave: `fonte:${l.fonte}`,
        // Mudou de novo, o "Não se aplica" de antes deixa de valer.
        alvo: l.mudouEm,
        assunto: 'peca',
        gravidade: 'baixa',
        titulo: `A página oficial mudou e ninguém conferiu: ${l.nome}`,
        consequencia: 'A mudança pode trazer um prazo ou uma versão que o Regem ainda não acompanha.',
        evidencia: `O trecho vigiado mudou em ${diaDe(l.mudouEm)}. O antes e o depois estão no console.`,
        prova_em,
        conserto: 'Ler o antes e o depois no console e marcar "Conferida" ou "Não se aplica". O achado fecha sozinho.',
      });
    const parada = l.conferidaEm && l.lidaEm && l.lidaEm > l.conferidaEm ? (agora.getTime() - new Date(l.conferidaEm).getTime()) / 86_400_000 : 0;
    if (parada > DIAS_SEM_LER_A_FONTE)
      achados.push({
        regra: 'fonte_sem_leitura',
        chave: `leitura:${l.fonte}`,
        assunto: 'peca',
        gravidade: 'baixa',
        titulo: `A página oficial não é lida há ${Math.floor(parada)} dias: ${l.nome}`,
        consequencia: 'Enquanto ela não responde, uma versão que venceu não aparece aqui.',
        evidencia: `Última leitura certa em ${diaDe(l.conferidaEm!)}. ${l.falha ? `O que ela responde hoje: ${umaLinha(l.falha)}` : 'Ela não respondeu.'}`,
        prova_em,
        conserto: 'Conferir se a página mudou de endereço e acertar o endereço vigiado.',
      });
  }
  return voltaDe('dependencias', ['dependencia_vencida', 'fonte_mudou', 'fonte_sem_leitura'], achados);
}

// ————————————————————————————————————————————————————————————————————————————— incidentes do servidor da loja (mig 414)

type RegraDaLoja = { horas: number; titulo: string; consequencia: string; conserto: string };
/**
 * O que vai para a fila, e depois de quantas horas aberto. O incidente que passa sozinho é da tela e dos avisos da loja; a fila
 * é do que precisa de conserto. A loja desliga o PC à noite e pode ter um dia de folga: por isso, 48 h sem sinal. A impressora
 * não vem: quem resolve é a loja.
 */
export const DA_LOJA_PARA_A_FILA: Readonly<Record<string, RegraDaLoja>> = {
  servidor_sem_sinal: { horas: 48, titulo: 'Servidor de uma loja sem sinal', consequencia: 'A loja segue sem o servidor dela: sem internet, ela não vende nem imprime.', conserto: 'Falar com a loja e ver se o PC está ligado e se o serviço do Regem subiu.' },
  servico_parado: { horas: 6, titulo: 'Serviço do Regem parado no servidor de uma loja', consequencia: 'Parte do sistema da loja não funciona até o serviço voltar.', conserto: 'Abrir a loja na aba "Frota" e religar o serviço.' },
  disco_baixo: { horas: 1, titulo: 'Disco quase cheio no servidor de uma loja', consequencia: 'Com o disco cheio, o banco da loja para de gravar e a cópia falha.', conserto: 'Liberar espaço no PC da loja.' },
  backup_atrasado: { horas: 6, titulo: 'Cópia atrasada no servidor de uma loja', consequencia: 'Se o PC quebrar, o que não subiu para a nuvem se perde.', conserto: 'Ver por que a cópia da madrugada falha e rodar uma agora.' },
  banco_em_risco: { horas: 1, titulo: 'Banco em risco no servidor de uma loja', consequencia: 'O banco pode parar de gravar ou já tem página com defeito.', conserto: 'Conferir a última cópia e agir no mesmo dia.' },
  relogio_desviado: { horas: 24, titulo: 'Relógio fora da hora no servidor de uma loja', consequencia: 'A sincronia usa a hora mais nova: com o relógio errado, uma edição boa pode ser descartada.', conserto: 'Ligar a hora automática do Windows no PC da loja.' },
  sync_falhando: { horas: 6, titulo: 'Sincronia falhando no servidor de uma loja', consequencia: 'O que a loja vende não chega à nuvem, e o que muda na nuvem não chega à loja.', conserto: 'Ler o motivo da falha na aba "Frota".' },
  rede_instavel: { horas: 24, titulo: 'Internet instável em uma loja', consequencia: 'Os pedidos do iFood, da 99 e do cardápio demoram a chegar.', conserto: 'Conferir a internet da loja com o provedor dela.' },
};

export type Incidente = { regra: string; chave: string; gravidade: string; equipamentoId: string | null; evidencia: Record<string, unknown> | null; primeiraEm: string };

/** Dias com mensagem, nos últimos 28, para dizer que um número recebe mesmo. */
export const DIAS_QUE_RECEBIA = 10;
export const HORAS_SEM_RECEBER = 72;
export type NumeroCalado = { empresaId: string; dias: number; ultima: string };

/** Só o que é número ou palavra do próprio vigia. O texto livre (o erro, o nome) fica no console. */
const DADO_DO_INCIDENTE: Readonly<Record<string, (v: any) => string | null>> = {
  livreMb: (v) => `${v} MB livres.`,
  servico: (v) => `Serviço: ${v}.`,
  horas: (v) => (v === null ? null : `Última cópia há ${v} horas.`),
  nuncaReportou: (v) => (v ? 'A loja nunca mandou uma cópia.' : null),
  falhasDeChecksum: (v) => (v > 0 ? `Páginas com defeito: ${v}.` : null),
  pctTransacoes: (v) => (v > 0 ? `${v}% do limite de transações.` : null),
  desvioS: (v) => `${v} segundos de diferença.`,
  falhasPct: (v) => `${v}% das conexões falharam.`,
};

/** `numeros` nulo: nesta volta ninguém olhou o WhatsApp (é uma vez por dia). A regra dele não entra e não fecha nada. */
export function voltaDosIncidentes(abertos: readonly Incidente[], numeros: readonly NumeroCalado[] | null, agora: Date, onde: string): VoltaPronta {
  const regras = Object.keys(DA_LOJA_PARA_A_FILA);
  const achados: AchadoDoVigia[] = [];
  for (const i of abertos) {
    const r = DA_LOJA_PARA_A_FILA[i.regra];
    const horas = (agora.getTime() - new Date(i.primeiraEm).getTime()) / 3_600_000;
    if (!r || horas < r.horas) continue;
    const servidor = (i.equipamentoId ?? '').slice(0, 8) || 'sem código';
    const dados = Object.entries(DADO_DO_INCIDENTE).flatMap(([campo, escrever]) => {
      const v = i.evidencia?.[campo];
      return v === undefined ? [] : [escrever(v)];
    });
    achados.push({
      regra: i.regra,
      // O mesmo servidor tem a mesma chave em várias regras: a regra entra nela.
      chave: `${i.regra}:${i.chave}`,
      assunto: 'servidor',
      // Nunca crítica: o aviso na hora, com a loja no meio do turno, já é do Mister e da tela de avisos da DMS.
      gravidade: i.gravidade === 'critico' ? 'alta' : 'media',
      titulo: `${r.titulo} (${servidor})`,
      consequencia: r.consequencia,
      evidencia: [`Aberto desde ${diaDe(i.primeiraEm)}.`, ...dados.filter(Boolean)].join('\n'),
      prova_em: `Console do Regem, abas "Frota" e "Avisos": ${onde}`,
      conserto: r.conserto,
    });
  }
  for (const n of numeros ?? [])
    achados.push({
      regra: 'whatsapp_sem_receber',
      chave: `whatsapp:${n.empresaId}`,
      assunto: 'servidor',
      gravidade: 'media',
      titulo: `O WhatsApp de uma empresa parou de receber mensagem (${n.empresaId.slice(0, 8)})`,
      consequencia: 'O cliente escreve e ninguém responde, nem o atendente virtual.',
      evidencia: `Recebia em ${quantos(n.dias, 'dia', 'dias')} dos últimos 28. A última mensagem chegou em ${diaDe(n.ultima)}.`,
      prova_em: `Console do Regem, aba "Integrações": ${onde}`,
      conserto: 'Mandar uma mensagem de teste ao número. Se ela não aparecer no Regem, conferir a assinatura do aplicativo na Meta.',
    });
  return voltaDe('incidentes_da_loja', [...regras, ...(numeros ? ['whatsapp_sem_receber'] : [])], achados);
}

// ————————————————————————————————————————————————————————————————————————————— auditor dos agentes (migs 415 e 592)

/** O gasto de ontem acima de tantas vezes a média dos dias com uso. */
export const FATOR_DO_GASTO = 4;
/** Abaixo disto no dia, em US$, nada: centavo dobra sem significar nada. */
export const PISO_DO_GASTO_USD = 1;
/** Sem uma semana de uso não há costume. */
export const DIAS_DO_COSTUME = 7;
export const FALHAS_NO_MINIMO = 10;
export const FRACAO_DE_FALHA = 0.2;
export const SEGURADAS_NO_MINIMO = 10;

/** O uso de um agente num dia, somado de todas as empresas. */
export type UsoDoAgente = { recurso: string; dia: string; chamadas: number; falhas: number; custoUsd: number };

const AGENTES: Readonly<Record<string, string>> = { atendente: 'Atendente virtual', copiloto: 'Copiloto do atendimento', foto_do_cliente: 'Leitura de foto do cliente', prova: 'Teste da chave de IA' };
export const nomeDoAgente = (recurso: string): string => AGENTES[recurso] ?? (recurso.startsWith('mister_') ? `Mister (${recurso.slice(7).replaceAll('_', ' ')})` : recurso.replaceAll('_', ' '));
const usd = (v: number) => `US$ ${v.toFixed(2).replace('.', ',')}`;

/** `seguradas` nulo: não deu para ler o diário do Mister (a regra não entra e não fecha nada). */
export function voltaDoAuditor(usos: readonly UsoDoAgente[], seguradas: number | null, hoje: string, onde: string): VoltaPronta {
  const ontem = somarDias(hoje, -1);
  const prova_em = `Console do Regem, aba "Mister": ${onde}`;
  const achados: AchadoDoVigia[] = [];
  for (const recurso of [...new Set(usos.map((u) => u.recurso))].sort()) {
    const doAgente = usos.filter((u) => u.recurso === recurso);
    const dia = doAgente.find((u) => u.dia === ontem);
    if (!dia) continue;
    const antes = doAgente.filter((u) => u.dia < ontem);
    const media = antes.length ? antes.reduce((s, u) => s + u.custoUsd, 0) / antes.length : 0;
    if (antes.length >= DIAS_DO_COSTUME && dia.custoUsd >= PISO_DO_GASTO_USD && dia.custoUsd > FATOR_DO_GASTO * media)
      achados.push({
        regra: 'gasto_da_ia',
        chave: `gasto:${recurso}`,
        assunto: 'agente',
        gravidade: 'media',
        titulo: `${nomeDoAgente(recurso)}: gastou muito mais IA que o costume`,
        consequencia: 'Se for laço ou abuso, o gasto segue subindo sem ninguém pedir nada.',
        evidencia: `Ontem, ${br(ontem)}: ${usd(dia.custoUsd)} em ${quantos(dia.chamadas, 'chamada', 'chamadas')}. A média dos ${antes.length} dias com uso antes dele é ${usd(media)}. Valores estimados pela tabela de preços.`,
        prova_em,
        conserto: 'Ver no console qual empresa puxou o uso e se foi gente perguntando ou a mesma consulta repetida.',
      });
    if (dia.falhas >= FALHAS_NO_MINIMO && dia.falhas >= dia.chamadas * FRACAO_DE_FALHA)
      achados.push({
        regra: 'ia_falhando',
        chave: `falha:${recurso}`,
        assunto: 'agente',
        gravidade: 'media',
        titulo: `${nomeDoAgente(recurso)}: a IA falhou em boa parte das vezes`,
        consequencia: 'Quem perguntou recebeu uma resposta mais simples, ou nenhuma.',
        evidencia: `Ontem, ${br(ontem)}: ${quantos(dia.falhas, 'falha', 'falhas')} em ${quantos(dia.chamadas, 'chamada', 'chamadas')}.`,
        prova_em,
        conserto: 'Ver o motivo das falhas: chave recusada, sem crédito, limite por minuto ou demora.',
      });
  }
  if (seguradas !== null && seguradas >= SEGURADAS_NO_MINIMO)
    achados.push({
      regra: 'teto_de_mensagens',
      chave: 'mister:teto',
      assunto: 'agente',
      gravidade: 'media',
      titulo: 'O teto do Mister segurou muitas mensagens',
      consequencia: 'Alguém quase recebeu uma enxurrada, e o que ficou para o resumo pode passar sem ser visto.',
      evidencia: `Ontem, ${br(ontem)}: ${quantos(seguradas, 'mensagem segurada', 'mensagens seguradas')} pelo teto da hora ou do dia.`,
      prova_em,
      conserto: 'Ver no diário do Mister qual assunto se repetiu e juntar os avisos dele num só.',
    });
  return voltaDe('auditor', ['gasto_da_ia', 'ia_falhando', ...(seguradas === null ? [] : ['teto_de_mensagens'])], achados);
}

// ————————————————————————————————————————————————————————————————————————————— as provas dos agentes (migs 424 e 543)

/** A última rodada terminada. Os casos são de empresa de teste, com fala inventada: aqui não há conversa de cliente. */
export type Rodada = { terminadaEm: string; versao: string; casos: ReadonlyArray<Record<string, any>> };

const daRodada = (r: Rodada) => `Rodada de ${diaDe(r.terminadaEm)}, versão ${r.versao}.`;

export function voltaDaProvaDoMister(r: Rodada, onde: string): VoltaPronta {
  const achados = r.casos
    .filter((c) => c.ok === false)
    .map((c): AchadoDoVigia => ({
      regra: 'caso_reprovado',
      chave: String(c.id),
      assunto: 'agente',
      gravidade: 'media',
      titulo: `O Mister errou a pergunta da prova: "${cortar(umaLinha(String(c.pergunta ?? c.id)), 120)}"`,
      consequencia: 'Quem fizer essa pergunta de verdade pode receber a mesma resposta errada.',
      evidencia: [daRodada(r), ...(Array.isArray(c.falhas) ? c.falhas.slice(0, 5).map((f: unknown) => umaLinha(String(f))) : [])].join('\n'),
      prova_em: `Console do Regem, aba "Mister", em "Qualidade": ${onde}`,
      conserto: 'Ler a resposta inteira no console, corrigir a causa e rodar a prova de novo. O achado fecha quando o caso passa.',
    }));
  return voltaDe('prova_mister', ['caso_reprovado'], achados);
}

export function voltaDaProvaDoAtendente(r: Rodada, onde: string): VoltaPronta {
  const achados = r.casos
    // `null` = a situação ficou fora da conversa por texto: não é falha.
    .filter((c) => c.resolveu === false || c.equipe === false)
    .map((c): AchadoDoVigia => ({
      regra: 'caso_reprovado',
      chave: String(c.id),
      assunto: 'agente',
      gravidade: 'media',
      titulo: `O atendente errou a situação da prova: "${cortar(umaLinha(String(c.titulo ?? c.id)), 120)}"`,
      consequencia: c.resolveu === false ? 'O cliente de verdade, na mesma situação, pode ficar sem solução.' : 'Na mesma situação, o caso pode ir à equipe sem precisar, ou deixar de ir.',
      evidencia: [
        daRodada(r),
        c.resolveu === false && c.resolveuMotivo ? `Resolver: ${umaLinha(String(c.resolveuMotivo))}` : '',
        c.equipe === false && c.equipeMotivo ? `Equipe: ${umaLinha(String(c.equipeMotivo))}` : '',
      ].filter(Boolean).join('\n'),
      prova_em: `Console do Regem, aba "Atendente": ${onde}`,
      conserto: 'Ler a conversa inteira no console, corrigir a causa e rodar a avaliação de novo. O achado fecha quando o caso passa.',
    }));
  return voltaDe('prova_atendente', ['caso_reprovado'], achados);
}
