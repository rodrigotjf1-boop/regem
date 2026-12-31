import { marketingNoMister } from '../mister-agente.regras';
import { situacoesDoMarketing } from '../mister-avisos-marketing';
import { cartaoDoMarketing } from '../mister-marketing';
import { lerMarketingDasLojas, lerMarketingParaAvisos } from '../mister-marketing.leitura';
import { completar, naData, plural, type ContextoDoQuadro, type LeitorDaArea, type OQueFalta, type Parte } from './quadro.comum';

const TELA = '/mister?parte=resumo';
const LIGACOES = '/integracoes';
const VAZIO = completar('O Liame não está ligado a esta loja', 'Ver os aplicativos conectados', LIGACOES);

/** O cartão "Marketing (Liame)" do Mister: a mesma leitura e a mesma conta. */
async function doCartao(c: ContextoDoQuadro): Promise<Parte> {
  const lojas = await lerMarketingDasLojas(c.db, c.tenantId, [...c.lojas]);
  const cartao = cartaoDoMarketing({
    agora: c.agora, escopo: { nivel: 'presidente', verValores: false }, gerenteVe: false, ligadoNaInstalacao: true, lojas, avisosAbertos: null,
  });
  const faltas: Record<string, OQueFalta> = {
    sem_liame: VAZIO,
    sem_permissao: completar('O Liame ainda não tem permissão para mandar o resumo', 'Ver os aplicativos conectados', LIGACOES),
    esperando_primeiro: { texto: 'Esperando o primeiro resumo do Liame', completar: null },
    velho: { texto: `O Liame não manda o resumo desde ${cartao.semNadaDesde?.quando ?? 'a semana passada'}`, completar: null },
  };
  const falta = faltas[cartao.situacao];
  if (falta) return { falta };
  const posts = cartao.numeros?.posts;
  const porSair = posts ? Math.max(posts.planejados - posts.publicados, 0) : null;
  const fins = lojas.map((l) => String((l.semana?.blocos as any)?.plano?.fim ?? '')).filter((d) => /^\d{4}-\d{2}-\d{2}/.test(d));
  return {
    fatos: [
      porSair === null ? `Resumo do Liame de ${(cartao.ultimoDoDia ?? cartao.ultimoDaSemana)?.quando ?? 'hoje'}`
        : porSair ? `${plural(porSair, 'postagem', 'postagens')} por sair` : 'Nenhuma postagem por sair',
    ],
    datas: fins.map((d) => naData(c, d, 'fim do plano de postagens')),
  };
}

/** Os avisos que o Liame mandou e estão abertos: aprovação vencendo, plano acabando, publicação que falhou, conta desconectada. */
async function dosAvisos(c: ContextoDoQuadro): Promise<Parte> {
  const lido = await lerMarketingParaAvisos(c.db, [c.tenantId]);
  const daqui = new Set(c.lojas.map((l) => l.id));
  const nome = new Map(lido.lojas.map((l) => [l.unidadeId, l.loja]));
  return {
    pede: situacoesDoMarketing(lido, c.agora, new Set())
      .filter((s) => s.tipo !== 'marketing_liame_parou' && !!s.unidadeId && daqui.has(s.unidadeId))
      .map((s) => {
        const loja = `${nome.get(s.unidadeId!) ?? ''} · `;
        return s.titulo.startsWith(loja) ? maiuscula(s.titulo.slice(loja.length).replace(/^marketing: /, '')) : s.titulo;
      }),
  };
}
const maiuscula = (t: string): string => t.slice(0, 1).toUpperCase() + t.slice(1);

export const MARKETING: LeitorDaArea = {
  area: 'Marketing', href: TELA, vazio: VAZIO,
  fontes: [{ soPresidente: true, ligada: marketingNoMister, ler: doCartao }, { soPresidente: true, ligada: marketingNoMister, ler: dosAvisos }],
};
