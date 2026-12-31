import { regrasDoSalaoDisponivel } from '../../../common/regras-do-salao';
import { CobrancasService } from '../../regras-do-salao/cobrancas.service';
import { PlacasService } from '../../regras-do-salao/placas.service';
import { completar, diaCurto, naData, nomeCurto, plural, se, type ContextoDoQuadro, type LeitorDaArea, type Parte } from './quadro.comum';

const TELA = '/docs?aba=salao';
const VAZIO = completar('Falta contar o que a loja faz no salão', 'Contar o que a loja faz', TELA);

/** Checklist & registros › Salão: as placas que a lei pede na cidade da loja e a noite de show. A regra que a DMS confere não conta como falta. */
async function dasPlacas(c: ContextoDoQuadro): Promise<Parte> {
  if (!c.lojas.length) return { falta: VAZIO };
  const aba = await c.achar(PlacasService).aba(c.user, c.unidade);
  const contaram = aba.lojas.filter((l) => l.contou);
  if (!contaram.length) return { falta: VAZIO };
  if (contaram.every((l) => !l.onde))
    return { falta: { texto: 'Falta a cidade da loja: sem ela, nenhuma regra do salão entra na conta', completar: c.presidente ? { rotulo: 'Completar o endereço', href: '/loja' } : null } };
  const n = { falta: 0, trocar: 0, foto: 0, conferindo: 0, ok: 0 };
  for (const p of aba.placas) n[p.situacao]++;
  // Nenhuma regra conferida ainda: dizer 'em dia' seria mentira, e dizer que falta também.
  const soConferindo = aba.placas.length > 0 && n.conferindo === aba.placas.length;
  const shows = aba.noites.filter((x) => x.chegando && x.faltam.length);
  const porContar = aba.lojas.length - contaram.length;
  return {
    ...(soConferindo ? { falta: { texto: 'A DMS está conferindo as regras do salão da sua cidade', completar: null } } : {}),
    pede: [
      ...shows.map((x) => `${x.faltam.length === 1 ? 'Falta 1 coisa' : `Faltam ${x.faltam.length} coisas`} para o show de ${diaCurto(x.dia, c.hoje)}${aba.lojas.length > 1 ? ` (${nomeCurto(x.loja, 40)})` : ''}`),
      ...se(n.falta, n.falta === 1 ? 'Falta 1 aviso que a lei pede no salão' : `Faltam ${n.falta} avisos que a lei pede no salão`),
      ...se(n.trocar, plural(n.trocar, 'papel do salão está velho', 'papéis do salão estão velhos')),
      ...se(n.foto, `${plural(n.foto, 'foto de placa', 'fotos de placas')} para refazer`),
    ],
    fatos: [
      ...se(n.ok, plural(n.ok, 'placa em dia', 'placas em dia')),
      ...se(n.conferindo, `${plural(n.conferindo, 'regra', 'regras')} que a DMS está conferindo`),
      ...se(!aba.placas.length, 'Nenhuma placa pedida para o que a loja faz'),
      ...se(porContar, porContar === 1 ? '1 loja ainda não contou o que faz no salão' : `${porContar} lojas ainda não contaram o que fazem no salão`),
    ],
    datas: [
      ...aba.noites.map((x) => naData(c, x.dia, 'show marcado')),
      ...aba.placas.flatMap((p) => (p.situacao === 'ok' && p.foto ? [naData(c, p.foto.proxima, `foto nova: ${nomeCurto(p.nome, 40)}`)] : [])),
    ],
  };
}

/** A mesma tela, "Cobranças": só quantas. O valor e a conta ficam lá. */
async function dasCobrancas(c: ContextoDoQuadro): Promise<Parte> {
  if (!c.lojas.length) return {};
  const { lojas, cobrancas } = await c.achar(CobrancasService).aba(c.user, c.unidade);
  const casos = lojas.reduce((s, l) => s + l.resumo.casos, 0);
  const perguntar = cobrancas.filter((x) => x.situacao === 'perguntar').length;
  return {
    pede: se(casos, casos === 1 ? '1 cobrança que a regra não deixa, para conferir' : `${casos} cobranças que a regra não deixa, para conferir`),
    fatos: se(perguntar, `${plural(perguntar, 'cobrança', 'cobranças')} para perguntar à equipe`),
  };
}

export const SALAO: LeitorDaArea = {
  area: 'Salão e direitos do cliente', href: TELA, vazio: VAZIO,
  fontes: [
    { chave: 'checklist', ligada: regrasDoSalaoDisponivel, ler: dasPlacas },
    { chave: 'checklist', ligada: regrasDoSalaoDisponivel, ler: dasCobrancas },
  ],
};
