import type { NivelDoMister } from './mister-agente.regras';
import { areasDe, type Area } from './mister-areas';
import type { ResultadoDaFerramenta } from './mister-ferramentas.service';
import { areaDaFerramenta, quadroNaConversa } from './quadro/quadro-ferramenta';
import { NAO_LI, NAO_LIGADA, NADA_A_MOSTRAR, type DataDaArea, type OQueFalta } from './quadro/quadro.comum';
import type { AreaDoQuadro } from './quadro/quadro.service';

// O QUADRO DAS ÁREAS NA LOJA DE TESTE DA AVALIAÇÃO (PV2a): o que `quadro_das_areas` devolve para o perfil da pergunta, montado pela mesma
// função da conversa. Os números são os das outras consultas da loja de teste (sexta, 13/11/2026, 20:15): o quadro e a consulta da área
// não podem se desmentir. Uma área não foi lida agora e outra está desligada, porque é aí que a resposta errada diria "em dia".

type Linha = Pick<AreaDoQuadro, 'situacao' | 'numero'> & { proxima?: DataDaArea; falta?: OQueFalta; leu?: string[]; esperando?: string[] };

const QUADRO: Record<Area, Linha> = {
  Estoque: { situacao: 'pede', numero: '1 lote vencido', proxima: { dia: '2026-11-14', texto: 'sáb, 14/11 · vence a alface americana' }, leu: ['1 lote vencido', '4 produtos abaixo do mínimo'] },
  Compras: { situacao: 'ok', numero: 'Nenhum pedido atrasado', leu: ['Nenhum pedido atrasado'] },
  Financeiro: { situacao: 'pede', numero: '2 contas vencidas', proxima: { dia: '2026-11-16', texto: 'seg, 16/11 · próxima conta a pagar' }, leu: ['2 contas vencidas', '9 contas a pagar em aberto'] },
  'Vendas e cardápio': { situacao: 'ok', numero: '1 turno de caixa aberto', leu: ['1 turno de caixa aberto'] },
  'Delivery e aplicativos': { situacao: 'nao_li', numero: NAO_LI },
  Marketing: { situacao: 'sem', numero: 'O Liame ainda não está ligado', falta: { texto: 'O Liame ainda não está ligado', completar: null } },
  'Reputação e clientes': { situacao: 'ok', numero: 'Nenhuma avaliação esperando resposta', leu: ['Nenhuma avaliação esperando resposta'] },
  Pessoas: { situacao: 'pede', numero: '1 turno sem gente no domingo', proxima: { dia: '2026-11-15', texto: 'dom, 15/11 · turno sem gente' }, leu: ['1 turno sem gente no domingo'] },
  Contabilidade: { situacao: 'ok', numero: 'Nenhuma guia atrasada', proxima: { dia: '2026-11-20', texto: 'sex, 20/11 · guia do Simples' }, leu: ['Nenhuma guia atrasada'] },
  Fiscal: { situacao: 'pede', numero: 'O certificado vence em 5 dias', proxima: { dia: '2026-11-18', texto: 'qua, 18/11 · vence o certificado digital' }, leu: ['O certificado vence em 5 dias'] },
  Jurídico: { situacao: 'ok', numero: 'Nenhum papel da Justiça a confirmar', leu: ['Nenhum papel da Justiça a confirmar'] },
  'Licenças e vistorias': { situacao: 'pede', numero: 'Papéis do fiscal com prazo correndo', leu: ['Papéis do fiscal com prazo correndo'] },
  'Segurança dos alimentos': { situacao: 'pede', numero: '2 medidas de hoje que faltam', leu: ['2 medidas de hoje que faltam'], esperando: ['Faltou medir o freezer da batata'] },
  Manutenção: { situacao: 'ok', numero: 'Nenhum serviço atrasado', leu: ['Nenhum serviço atrasado'] },
  'Custos e taxas': { situacao: 'sem', numero: NAO_LIGADA, falta: { texto: NAO_LIGADA, completar: null } },
  'Tecnologia e dados': { situacao: 'ok', numero: 'O servidor da loja está respondendo', leu: ['O servidor da loja está respondendo'] },
  'Salão e direitos do cliente': { situacao: 'sem', numero: 'Falta a cidade da loja', falta: { texto: 'Falta a cidade da loja', completar: { rotulo: 'Configurações › Empresa', href: '/configuracoes/empresa' } } },
};

/** `quadro_das_areas` na loja de teste: as áreas do nível de quem pergunta, e nenhuma outra. */
export function quadroNaAvaliacao(en: Record<string, unknown>, quem: { nivel: NivelDoMister }): ResultadoDaFerramenta {
  const minhas = areasDe(quem.nivel);
  const uma = areaDaFerramenta(en.areaDaLoja);
  if (uma && !minhas.includes(uma)) return { ok: false, dados: { erro: 'Esta área é só do presidente.' } };
  const areas = (uma ? [uma] : minhas).map((area): AreaDoQuadro => {
    const l = QUADRO[area];
    // Quem não é o presidente não fica sabendo que a peça está desligada: lê que não há o que mostrar.
    const falta = l.falta?.texto === NAO_LIGADA && quem.nivel !== 'presidente' ? { ...l.falta, texto: NADA_A_MOSTRAR } : (l.falta ?? null);
    return {
      area, situacao: l.situacao, numero: falta?.texto ?? l.numero, proxima: l.proxima ?? null, falta, href: null, leu: l.leu ?? [], incompleta: false,
      esperando: (l.esperando ?? []).map((titulo, i) => ({ id: `quadro-${i}`, titulo, ate: null })),
    };
  });
  return { ok: true, dados: quadroNaConversa({ lidoEm: '2026-11-13T23:15:00.000Z', nivel: quem.nivel, loja: { id: 'loja-de-teste', nome: 'Loja Centro' }, areas }, '20:15') };
}
