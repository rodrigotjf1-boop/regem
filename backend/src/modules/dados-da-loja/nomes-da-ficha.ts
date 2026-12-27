// OS NOMES DO QUE A FICHA GUARDA EM CÓDIGO (CD1): a cópia vai para a pessoa, e "ate6m" ou "fund_inc" não diz nada a ela. São os mesmos nomes que
// a página de vagas mostrou na hora de preencher (`frontend/src/lib/vagas-ficha.ts`), sem os desenhos, que a letra do PDF não escreve. O
// `nomes-da-ficha.spec.ts` reprova o código novo da ficha (`vagas/vagas.ts`) que ficar sem nome aqui.

type Nomes = Readonly<Record<string, string>>;

export const SETOR: Nomes = {
  chapa: 'Chapa', fritadeira: 'Fritadeira', montagem: 'Montagem', producao: 'Produção', atendimento: 'Atendimento', delivery: 'Delivery', nenhum: 'Ainda não tenho prática',
};
export const DIA: Nomes = { seg: 'segunda', ter: 'terça', qua: 'quarta', qui: 'quinta', sex: 'sexta', sab: 'sábado', dom: 'domingo' };
export const TEMPO: Nomes = { ate6m: 'Menos de 6 meses', '6m1a': '6 meses a 1 ano', '1a2a': '1 a 2 anos', '2a': 'Mais de 2 anos' };
export const VINCULO: Nomes = { carteira: 'Carteira assinada', informal: 'Informal (sem carteira)' };
export const CARGO: Nomes = { lider_turno: 'Líder de turno', supervisor: 'Supervisor(a)', gerente: 'Gerente', outro: 'Outro' };
export const EQUIPE: Nomes = { ate5: 'até 5 pessoas', '6a15': '6 a 15 pessoas', '16': 'mais de 15 pessoas' };
export const GRAU: Nomes = {
  fundamental: 'Ensino fundamental', medio: 'Ensino médio', eja: 'Supletivo (EJA)', tecnico: 'Curso técnico', faculdade: 'Faculdade', pos: 'Pós-graduação',
  fund_inc: 'Fundamental incompleto', fund: 'Fundamental completo', medio_inc: 'Médio incompleto', sup_inc: 'Faculdade incompleta', superior: 'Faculdade completa',
};
export const TURNO_DO_ESTUDO: Nomes = { manha: 'Manhã', tarde: 'Tarde', noite: 'Noite', ead: 'On-line (EAD)' };
export const MEIO: Nomes = { publico: 'Ônibus, trem, metrô ou BRT', uber: 'Uber ou app de corrida', pe: 'A pé', bike: 'Bicicleta', proprio: 'Moto ou carro' };
export const UBER: Nomes = { sem_onibus: 'Não passa ônibus perto', madrugada: 'Para voltar de madrugada', rapido: 'É mais rápido', seguranca: 'Por segurança', outro: 'Outro motivo' };
export const COMECA: Nomes = { imediato: 'Imediatamente', '15d': 'Em até 15 dias', '30d': 'Em até 30 dias', aviso: 'Depois do aviso prévio' };
export const ORIGEM: Nomes = { qr_loja: 'QR code na loja', instagram: 'Instagram', whatsapp: 'WhatsApp', indicacao: 'Indicação', outro: 'Outro' };
export const CURSO: Nomes = { fazendo: 'Fazendo agora', fez: 'Já fez', nunca: 'Nunca fez', concluido: 'Concluído', parou: 'Não terminei' };
export const SITUACAO: Nomes = {
  pre_entrevista: 'Em pré-entrevista', novo: 'Novo', analise: 'Em análise', entrevista: 'Entrevista', aprovado: 'Aprovado', contratado: 'Contratado', banco: 'Banco de talentos',
  reprovado: 'Não seguiu',
};
const FUNCAO: Nomes = { chapeiro: 'Chapeiro(a)', auxiliar: 'Auxiliar de cozinha', atendimento: 'Atendimento', supervisao: 'Supervisor(a) de cozinha', gerencia: 'Gerência' };

/** As respostas da pré-entrevista, pelo WhatsApp. */
export const PRATICA: Nomes = { sim: 'Sim', primeiro: 'Ainda não', outra: 'Em outra função' };
export const TURNO: Nomes = { dia: 'Dia', noite: 'Noite', tanto: 'Dia e noite' };
export const TIPO_DA_VAGA: Nomes = { horista: 'Intermitente', fixa: 'Só vaga fixa', tanto: 'Os dois' };
export const ATE_A_LOJA: Nomes = { ate_15: 'Até 15 min', '15_30': 'De 15 a 30 min', '30_60': 'De 30 min a 1 h', mais_60: 'Mais de 1 h' };
export const TEM: Nomes = { tem: 'Tem', nao_tem: 'Não tem', nao_sei: 'Não sabe' };
export const SIM_OU_NAO: Nomes = { sim: 'Sim', nao: 'Não', tirando: 'Tirando', alguns: 'Alguns' };

export const DECISAO: Nomes = { intermitente: 'Intermitente', clt_12x36: 'Vaga CLT 12x36', clt_5x2: 'Vaga CLT 5x2', nao_seguir: 'Não seguir' };
export const MOTIVO: Nomes = { horario: 'o horário não combina', vaga_preenchida: 'a vaga foi preenchida', impedimento_legal: 'há um impedimento legal' };

/** Da ficha de admissão: os códigos do eSocial, com os nomes que a página da admissão mostrou. */
export const RACA: Nomes = { 1: 'Branca', 2: 'Preta', 3: 'Parda', 4: 'Amarela', 5: 'Indígena' };
export const ESTADO_CIVIL: Nomes = { 1: 'Solteiro(a)', 2: 'Casado(a)', 3: 'Divorciado(a)', 4: 'Separado(a)', 5: 'Viúvo(a)' };
export const ESCOLARIDADE: Nomes = {
  '01': 'Não sabe ler nem escrever', '02': 'Até o 5º ano, sem terminar', '03': '5º ano completo', '04': 'Do 6º ao 9º ano, sem terminar', '05': 'Ensino fundamental completo',
  '06': 'Ensino médio incompleto', '07': 'Ensino médio completo', '08': 'Superior incompleto', '09': 'Superior completo', '10': 'Pós-graduação', '11': 'Mestrado', '12': 'Doutorado',
};
export const DEFICIENCIA: Nomes = {
  fisica: 'Física', visual: 'Visual', auditiva: 'Auditiva', mental: 'Mental', intelectual: 'Intelectual', reabilitado: 'Reabilitado(a) ou readaptado(a)',
};
export const SEXO: Nomes = { M: 'Masculino', F: 'Feminino' };

/** O código que não tem nome (a função que a loja criou, um valor antigo) sai legível: "chapeiro_noite" vira "Chapeiro noite". */
export function nomeDe(nomes: Nomes, codigo: unknown): string {
  const c = String(codigo ?? '').trim();
  if (!c) return '';
  if (Object.prototype.hasOwnProperty.call(nomes, c)) return nomes[c];
  const t = c.replace(/[-_]+/g, ' ').trim();
  return t.charAt(0).toUpperCase() + t.slice(1);
}
export const nomeDaFuncao = (codigo: unknown): string => nomeDe(FUNCAO, codigo);
