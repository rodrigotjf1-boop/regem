import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../../auth/auth-user';
import { estaNaListaDeExclusao } from '../../../common/consentimento-marketing';
import { emailLigado } from '../../../common/mailer';
import { chaveTelefone } from '../../../common/telefone-chave';
import { emailParaEnvio, telefoneParaWhatsapp } from '../../compras/pedido-texto';
import { canalDoTrabalhador, conversaNaJanela, type CanalDaLoja } from '../../convocacao/canal-do-trabalhador';
import { linhas, type Executor } from '../compras-prontas.comum';
import type { QuemRecebe } from './envio.banco';
import type { Via } from './envio';
import type { Impede } from './envio.textos';
import { MODELO_DO_PEDIDO } from './modelo-do-pedido';

// POR ONDE A MENSAGEM PODE SAIR, agora: o e-mail do Regem e o WhatsApp da loja. As mesmas leituras respondem a tela, a porta e a reserva.

export type Canais = {
  /** O e-mail de quem manda: é nele que a resposta do fornecedor chega. */
  meuEmail: string | null;
  loja: CanalDaLoja;
};

/** `modelo`: o que a Meta tem de ter aprovado para esta mensagem sair fora da conversa aberta. */
export async function lerCanais(ex: Executor, u: Pick<AuthUser, 'tenantId' | 'colaboradorId'>, modelo: string = MODELO_DO_PEDIDO): Promise<Canais> {
  const [eu] = u.colaboradorId
    ? linhas(await ex.execute(sql`select email from colaborador where id = ${u.colaboradorId}::uuid and tenant_id = ${u.tenantId}::uuid and deleted_at is null`))
    : [];
  return { meuEmail: emailParaEnvio(eu?.email), loja: await canalDoTrabalhador(ex, u.tenantId, modelo) };
}

export type Vias = {
  email: Via<Impede>;
  whatsapp: Via<Impede>;
  /** O número da conversa aberta nas últimas 24 horas no WhatsApp oficial: nela a mensagem vai como texto, sem o modelo. */
  naConversa: string | null;
};

const viaDoEmail = (c: Canais, f: Pick<QuemRecebe, 'email'>): Via<Impede> => {
  const para = emailParaEnvio(f.email);
  const impede: Impede | null = !para ? 'sem_email' : !emailLigado() ? 'email_fora' : !c.meuEmail ? 'sem_o_seu_email' : null;
  return impede ? { canal: 'email', para: null, impede } : { canal: 'email', para: para as string };
};

/** A situação do modelo na Meta que ainda não deixa mandar. */
const doModelo = (situacao: string | null): Impede | null =>
  situacao === 'aprovado' ? null : situacao === 'pendente' ? 'modelo_em_analise' : situacao === 'rejeitado' || situacao === 'pausado' ? 'modelo_recusado' : 'sem_modelo';

/** Os dois canais para este fornecedor. O WhatsApp só para quem disse que aceita, naquele número, e não pediu para parar. */
export async function lerVias(ex: Executor, tenantId: string, c: Canais, f: QuemRecebe): Promise<Vias> {
  const email = viaDoEmail(c, f);
  const nao = (impede: Impede): Vias => ({ email, whatsapp: { canal: 'whatsapp', para: null, impede }, naConversa: null });
  const para = telefoneParaWhatsapp(f.telefone);
  if (!para) return nao('sem_telefone');
  if (c.loja.tipo === 'sem_whatsapp') return nao('sem_whatsapp');
  if (!f.aceiteEm) return nao('sem_aceite');
  if (f.aceiteChave !== chaveTelefone(para)) return nao('aceite_de_outro');
  if (await estaNaListaDeExclusao(ex, tenantId, para)) return nao('pediu_para_parar');
  const naConversa = c.loja.tipo === 'cloud' ? await conversaNaJanela(ex, tenantId, para) : null;
  const impede = c.loja.tipo === 'cloud' && !naConversa ? doModelo(c.loja.modelo) : null;
  return impede ? nao(impede) : { email, whatsapp: { canal: 'whatsapp', para }, naConversa };
}
