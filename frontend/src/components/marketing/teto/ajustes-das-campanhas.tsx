'use client';

import { useState } from 'react';
import { ApiError, handleApiError } from '@/lib/api';
import { valoresDepoisDeSalvar } from '@/lib/ajustes-depois-de-salvar';
import { apiCampanhasComTeto } from '@/lib/api-campanhas-com-teto';
import type { AjustesDasCampanhas } from '@/lib/campanhas-com-teto';
import { toast } from '@/lib/toast';
import { useLevarOFoco } from '@/lib/use-levar-o-foco';
import { Ajustes, alterados, type GrupoDeAjustes, type Valores } from '@/components/ui/ajustes';
import { Button } from '@/components/ui/button';
import { Dialogo, Gaveta } from '@/components/ui/sobreposto';

// OS AJUSTES DAS CAMPANHAS (só do presidente), pelo botão "Ajustes" da aba Propostas. O que tem cadeado não se desliga: mandar com o PIN, o que
// a lei não deixa e as automáticas dentro do teto. Só o que mudou vai à porta (V16).

const ID = 'campanhas-ajustes';
const travado = (texto: string) => () => <span className="block text-sm font-semibold">🔒 {texto}</span>;
const escrito = (texto: string) => () => <span className="block text-sm font-semibold">{texto}</span>;

const gruposDe = (dias: number): GrupoDeAjustes[] => [
  {
    titulo: 'As propostas',
    itens: [
      {
        id: 'porSemana', rotulo: 'Propostas por semana', ajuda: 'Só proponho quando há motivo.', tipo: 'selecao',
        opcoes: [1, 2, 3].map((n) => ({ v: String(n), rotulo: `Até ${n}` })),
      },
      {
        id: 'pctSemReceber', rotulo: 'Quantos ficam sem receber', ajuda: 'É o que mostra se valeu.', tipo: 'selecao', palavras: 'comparação sorteio medir',
        opcoes: [10, 20].map((n) => ({ v: String(n), rotulo: `${n} de cada 100` })),
      },
      { id: 'dias', rotulo: 'Uma oferta por cliente', ajuda: 'Muda na aba Automáticas. E ninguém recebe mais de duas por mês.', tipo: 'livre', desenhar: escrito(`A cada ${dias} dias`) },
      { id: 'automaticas', rotulo: 'As automáticas entram no teto', ajuda: 'Aniversário, "sentimos sua falta" e cashback.', tipo: 'livre', desenhar: travado('Sempre') },
      { id: 'mandar', rotulo: 'Mandar uma campanha', tipo: 'livre', palavras: 'PIN', desenhar: travado('Com "enviar", o número e o PIN') },
      { id: 'verba', rotulo: 'Mudar a verba de um anúncio', tipo: 'livre', palavras: 'Instagram Google', desenhar: travado('Só no Liame') },
      {
        id: 'avisoDaVerba', rotulo: 'Avisar quando a verba do anúncio acabar antes', ajuda: 'O aviso chega pelo Mister, só ao presidente.', tipo: 'livre',
        palavras: 'Instagram Google WhatsApp', desenhar: escrito('Em Mister › Avisos e relatórios'),
      },
    ],
  },
  {
    titulo: 'O que eu seguro',
    itens: [
      { id: 'sorteio', rotulo: 'Sorteio, rifa e vale-brinde', ajuda: 'Sem a autorização do governo.', tipo: 'livre', desenhar: travado('Sempre') },
      { id: 'pressa', rotulo: '"Se atrasar, é grátis"', tipo: 'livre', desenhar: travado('Sempre') },
      { id: 'avaliacao', rotulo: 'Brinde em troca de avaliação', tipo: 'livre', desenhar: travado('Sempre') },
      { id: 'bebida', rotulo: 'Bebida para quem não informou a idade', tipo: 'livre', desenhar: travado('Sempre') },
    ],
  },
];

const naTela = (a: Pick<AjustesDasCampanhas, 'porSemana' | 'pctSemReceber'>): Valores => ({ porSemana: String(a.porSemana), pctSemReceber: String(a.pctSemReceber) });

export function GavetaDosAjustes({ ajustes, aoSalvo, aoReler, aoFechar, voltarPara }: {
  ajustes: AjustesDasCampanhas;
  /** Gravou: a aba lê de novo. */
  aoSalvo: () => void;
  /** Outra pessoa mudou no meio: fecha e lê de novo. */
  aoReler: () => void;
  aoFechar: () => void;
  voltarPara: string;
}) {
  const [versao, setVersao] = useState(ajustes.versao);
  const [salvos, setSalvos] = useState<Valores>(() => naTela(ajustes));
  const [valores, setValores] = useState<Valores>(salvos);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');
  const [saindo, setSaindo] = useState(false);
  const grupos = gruposDe(ajustes.diasEntreOfertas);
  const mudaram = alterados(grupos, valores, salvos);
  const irPara = useLevarOFoco();

  const salvar = async () => {
    if (salvando || !mudaram.length) return;
    setErro('');
    setSalvando(true);
    try {
      const enviados = valores;
      const novos = await apiCampanhasComTeto.salvarAjustes(versao, Object.fromEntries(mudaram.map((k) => [k, Number(valores[k])])));
      const gravados = naTela(novos);
      setVersao(novos.versao);
      setSalvos(gravados);
      // O que a pessoa mudou enquanto salvava fica na tela, por salvar (V64).
      setValores((agora) => valoresDepoisDeSalvar(enviados, agora, gravados));
      toast.success('Ajustes salvos.');
      irPara(`${ID}-titulo`, true);
      aoSalvo();
    } catch (e) {
      if (e instanceof ApiError && e.code === 'AJUSTES_MUDARAM') {
        toast.error(handleApiError(e), 9000);
        return aoReler();
      }
      setErro(handleApiError(e, 'tente de novo.'));
    } finally {
      setSalvando(false);
    }
  };

  return (
    <>
      <Gaveta titulo="Ajustes das campanhas" aoFechar={() => (mudaram.length ? setSaindo(true) : aoFechar())} voltarPara={voltarPara} media>
        <Ajustes
          id={ID}
          titulo="Campanhas com teto"
          grupos={grupos}
          valores={valores}
          salvos={salvos}
          aoMudar={(chave, valor) => setValores((v) => ({ ...v, [chave]: valor }))}
          aoSalvar={() => void salvar()}
          aoDescartar={() => {
            setValores(salvos);
            setErro('');
            irPara(`${ID}-titulo`, true);
          }}
          salvando={salvando}
          erro={erro}
        />
      </Gaveta>
      {saindo && (
        <Dialogo
          alerta
          titulo="Sair sem salvar?"
          aoFechar={() => setSaindo(false)}
          rodape={
            <>
              <Button type="button" variant="outline" data-foco-inicial onClick={() => setSaindo(false)}>
                Continuar editando
              </Button>
              <Button type="button" variant="destructive" onClick={aoFechar}>
                Sair sem salvar
              </Button>
            </>
          }
        >
          <p className="text-sm">O que você mudou nos ajustes ainda não foi salvo. Se sair agora, se perde.</p>
        </Dialogo>
      )}
    </>
  );
}
