import { sql } from 'drizzle-orm';
import { sugestoesDeForaLigadas } from '../../../common/sugestoes-de-fora';
import { linhas, semTabela, sqlInstante, type Executor } from '../../compras-prontas/compras-prontas.comum';
import { SISTEMAS, ehSistemaDeFora, ehTipoDeFora, type TipoDeFora } from './catalogo';

// O QUE A PORTA DAS SUGESTÕES RECUSOU, para o console da DMS (mig 671, só nuvem) — só contagens, por sistema, assunto e motivo. A tabela não tem empresa, loja
// nem nada do que veio, e por isso a tela também não: ela diz qual produto precisa de conserto, nunca de quem era a loja.

const DIAS = 30;

const ASSUNTO: Record<TipoDeFora, string> = {
  'cardapio.item_fora_do_ar': 'Item fora do ar no iFood',
  'totem.parado': 'Totem parado',
  'tv.parada': 'TV parada',
  'campanha.espera_aprovacao': 'Campanha esperando aprovação',
};

const PORQUE: Record<string, string> = {
  outro_produto: 'Assinou como se fosse outro produto',
  outra_empresa: 'Falou de uma empresa ou de uma loja que não é a da ligação',
  tipo_de_outro: 'Mandou um assunto que é de outro produto',
  efeito_fora_do_tipo: 'Pediu uma ação que não existe para este assunto',
  nivel_mais_fraco: 'Pediu uma ação sem a confirmação que ela exige',
};

export type SugestoesRecusadas = {
  /** A variável `SUGESTOES_DE_FORA` desta instalação. */
  ligada: boolean;
  dias: number;
  total: number;
  linhas: { sistema: string; assunto: string; porque: string; quantas: number; ultimaEm: string }[];
};

export async function sugestoesRecusadas(ex: Executor): Promise<SugestoesRecusadas> {
  const ligada = sugestoesDeForaLigadas();
  let lidas: { produto: string; tipo: string; motivo: string; quantas: number; ultimaEm: string }[] = [];
  try {
    lidas = linhas(
      await ex.execute(sql`
        select r.produto, r.tipo, r.motivo, sum(r.quantas)::int as quantas, ${sqlInstante(sql`max(r.ultima_em)`)} as "ultimaEm"
          from sugestao_de_fora_recusa r
         where r.ultima_em > now() - make_interval(days => ${DIAS})
         group by r.produto, r.tipo, r.motivo
         order by max(r.ultima_em) desc, r.produto collate "C", r.tipo collate "C", r.motivo collate "C"`),
    );
  } catch (e) {
    if (!semTabela(e)) throw e; // a instalação ainda sem a 671 não tem o que contar
  }
  return {
    ligada,
    dias: DIAS,
    total: lidas.reduce((s, l) => s + Number(l.quantas), 0),
    linhas: lidas.map((l) => ({
      sistema: ehSistemaDeFora(l.produto) ? SISTEMAS[l.produto] : l.produto,
      assunto: ehTipoDeFora(l.tipo) ? ASSUNTO[l.tipo] : 'Assunto que o Regem não conhece',
      porque: PORQUE[l.motivo] ?? 'Outro motivo',
      quantas: Number(l.quantas),
      ultimaEm: l.ultimaEm,
    })),
  };
}
