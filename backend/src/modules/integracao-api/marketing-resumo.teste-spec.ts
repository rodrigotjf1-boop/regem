// Os exemplos do resumo do marketing (PC11a, mig 541) para os testes — fora do build e do jest (`teste-spec`). Fictícios.

/* eslint-disable @typescript-eslint/no-explicit-any */

export const LINK = 'https://app.agencialiame.com/agenda?semana=2026-11-30';
export const UUID = '1f0c2a3b-0000-4000-8000-000000000007';

/** Um resumo da semana com os nove blocos, como a PC10 do Liame vai mandar. */
export function resumoCompleto(): any {
  return {
    formato: 1,
    tipo: 'semana',
    referencia: '2026-11-23',
    periodo: { de: '2026-11-23', ate: '2026-11-29' },
    gerado_em: '2026-11-30T10:00:00-03:00',
    blocos: {
      plano: {
        objetivo: 'engajamento',
        inicio: '2026-11-23',
        fim: '2026-12-20',
        formatos: [
          { formato: 'foto', planejados: 4, publicados: 4, atrasados: 0, falharam: 0 },
          { formato: 'reels', planejados: 1, publicados: 0, atrasados: 1, falharam: 0 },
        ],
        aguardando_aprovacao: { quantidade: 6, prazo: '2026-11-29T22:00:00-03:00' },
        proximos_7_dias: [{ dia: '2026-11-30', formato: 'reels', quantidade: 1 }],
        link: LINK,
      },
      desempenho: {
        formatos: [{ formato: 'foto', posts: 4, alcance: 2360, visualizacoes: 5100, envios: 9, salvos: 14, comentarios: 3, alcance_medio: 590 }],
        seguidores_ganhos: 21,
        visitas_perfil: 310,
        melhores: [{ formato: 'carrossel', publicado_em: '2026-11-25T19:00:00-03:00', alcance: 702, envios: 4, salvos: 6, link: LINK }],
        piores: [],
        comparacao: { alcance_semana_anterior_pct: -9, alcance_media_4_semanas_pct: null },
      },
      vendas: {
        pedidos: 14,
        receita_centavos: 67200,
        cupons_usados: 5,
        produto_destacado: { produto_id: UUID, nome: 'TRIO 08', antes: { pedidos: 40, receita_centavos: 160000 }, durante: { pedidos: 52, receita_centavos: 208000 } },
      },
      campanhas: {
        verba_gasta_centavos: 9600,
        verba_planejada_centavos: 15000,
        pedidos: 11,
        receita_centavos: 52800,
        custo_por_pedido_centavos: 873,
        retorno: 5.5,
        ritmo: 'no_ritmo',
        itens: [
          {
            nome: 'Trio da semana',
            origem: 'post',
            inicio: '2026-11-25',
            fim: null,
            verba_gasta_centavos: 9600,
            verba_planejada_centavos: 15000,
            pedidos: 11,
            receita_centavos: 52800,
            situacao: 'ativa',
            link: LINK,
          },
        ],
      },
      objetivo: { metrica: 'envios_por_mil', meta: 2.5, realizado: 2.2, situacao: 'abaixo' },
      material: { fotos_novas: 3, videos_novos: 0, itens_parados: 1, a_produzir: [{ nome: 'Vídeo do TRIO 08', formato: 'reels', produto_id: UUID }], link: LINK },
      agenda: { itens: [{ data: '2026-12-08', tipo: 'data_comemorativa', nome: 'Dia da Família', sugestao: 'Post do combo família na véspera.' }] },
      sugestoes: {
        itens: [
          {
            acao: 'mudar',
            texto: 'Trocar 2 fotos por 2 Reels.',
            porque: 'O Reels alcança cerca de 3,7 vezes a foto (3.009 contra 814) e não sai Reels há 6 semanas.',
            numeros: [{ chave: 'alcance_medio_reels', valor: 3009 }, { chave: 'alcance_medio_foto', valor: 814 }],
            link: LINK,
          },
        ],
      },
      avisos: { itens: [{ tipo: 'aprovacao_vencendo', situacao: 'aberto', desde: '2026-11-29T18:00:00-03:00', prazo: '2026-11-29T22:00:00-03:00', quantidade: 6, link: LINK }] },
    },
  };
}

export function avisoDoMarketing(mudar: Record<string, unknown> = {}): any {
  return {
    formato: 1,
    tipo: 'aviso',
    referencia: 'conta-desconectada:instagram:2026-11-30',
    gerado_em: '2026-11-30T14:05:10Z',
    aviso: { tipo: 'conta_desconectada', situacao: 'aberto', desde: '2026-11-30T14:05:00Z', conta: 'instagram', link: 'https://app.agencialiame.com/contas' },
    ...mudar,
  };
}
