'use client';

import { useEffect, useState } from 'react';
import { valoresDepoisDeSalvar } from '@/lib/ajustes-depois-de-salvar';
import { ApiError, handleApiError } from '@/lib/api';
import { apiIaDoDono } from '@/lib/api-ia-do-dono';
import { LIMITES_POR_HORA, PEDE_RELER, VALE_DIAS, type AjusteDaIa } from '@/lib/ia-do-dono';
import { toast } from '@/lib/toast';
import { useLevarOFoco } from '@/lib/use-levar-o-foco';
import { BlocoDoPin, usePin } from '@/components/financeiro/contas/pin';
import { Dica, Quadro, useDecisao } from '@/components/mister/autorizacoes/pecas';
import { Ajustes, alterados, type GrupoDeAjustes, type Valores } from '@/components/ui/ajustes';

// OS AJUSTES DA IA DO DONO, só do presidente. O prazo vale para a ligação nova e para a renovada; o limite e a venda da 99, para todas, na consulta
// seguinte. Passar a incluir a 99 pede o PIN à parte. O que tem cadeado não se desliga.

const ID = 'ia-do-dono-ajustes';
const cadeado = (texto: string) => () => <span className="block text-sm font-semibold">🔒 {texto}</span>;
const GRUPOS: GrupoDeAjustes[] = [
  {
    titulo: 'A sua IA',
    itens: [
      { id: 'valeDias', rotulo: 'Cada ligação vale por', ajuda: 'Depois, precisa renovar com o PIN. Vale para as novas e as renovadas.', tipo: 'selecao', palavras: 'prazo renovar', opcoes: VALE_DIAS.map((n) => ({ v: String(n), rotulo: `${n} dias` })) },
      { id: 'limiteHora', rotulo: 'Parar sozinha acima de', ajuda: 'E aviso você na hora.', tipo: 'selecao', palavras: 'limite hora', opcoes: LIMITES_POR_HORA.map((n) => ({ v: String(n), rotulo: `${n} consultas por hora` })) },
      { id: 'venda99', rotulo: 'Incluir a venda da 99', ajuda: 'Pede a sua autorização à parte.', tipo: 'chave' },
    ],
  },
  {
    titulo: 'O que não muda',
    itens: [
      { id: 'mudar', rotulo: 'Mudar, pagar ou aprovar', tipo: 'livre', desenhar: cadeado('A sua IA nunca pode') },
      { id: 'pessoas', rotulo: 'Dado de cliente e da equipe', tipo: 'livre', desenhar: cadeado('Não sai') },
      { id: 'ifood', rotulo: 'Venda do iFood', tipo: 'livre', desenhar: cadeado('Não sai') },
      { id: 'texto', rotulo: 'Texto que outra pessoa escreveu', tipo: 'livre', desenhar: cadeado('Não sai') },
      { id: 'quemLiga', rotulo: 'Quem liga uma IA', tipo: 'livre', palavras: 'presidente PIN', desenhar: cadeado('Só o presidente, com o PIN') },
    ],
  },
];
const naTela = (a: AjusteDaIa): Valores => ({ valeDias: String(a.valeDias), limiteHora: String(a.limiteHora), venda99: a.venda99 });
const comoVai = (v: Valores, versao: number): AjusteDaIa => ({ valeDias: Number(v.valeDias), limiteHora: Number(v.limiteHora), venda99: v.venda99 === true, versao });
const MUDARAM = 'Os ajustes mudaram em outra tela. Confira e salve de novo.';

export function AjustesDaIa({ ajuste, aoSalvo, aoPendentes }: { ajuste: AjusteDaIa; /** Lê o quadro de novo. */ aoSalvo: () => void; aoPendentes: (n: number) => void }) {
  // O gravado mais novo entre o que a tela leu e o que a última gravação devolveu.
  const [gravado, setGravado] = useState(ajuste);
  const atual = gravado.versao > ajuste.versao ? gravado : ajuste;
  const salvos = naTela(atual);
  const [valores, setValores] = useState<Valores>(salvos);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');
  const [comPin, setComPin] = useState(false);
  const irPara = useLevarOFoco();
  const irParaOTitulo = () => irPara(`${ID}-titulo`, true);
  const pendentes = alterados(GRUPOS, valores, salvos).length;
  const avisar = aoPendentes;
  useEffect(() => {
    avisar(pendentes);
    return () => avisar(0);
  }, [pendentes, avisar]);

  const depoisDeSalvar = (enviados: Valores, novos: AjusteDaIa) => {
    setGravado(novos);
    // O que a pessoa mudou enquanto salvava fica na tela, por salvar (V64).
    setValores((agora) => valoresDepoisDeSalvar(enviados, agora, naTela(novos)));
    toast.success('Ajustes salvos.');
    irParaOTitulo();
    aoSalvo();
  };
  const salvar = async () => {
    if (salvando || !pendentes) return;
    setErro('');
    // Só o primeiro "sim" à 99 pede o PIN: tirar não pede.
    if (valores.venda99 === true && !atual.venda99) return setComPin(true);
    setSalvando(true);
    try {
      const enviados = valores;
      depoisDeSalvar(enviados, await apiIaDoDono.ajustar(comoVai(enviados, atual.versao)));
    } catch (e) {
      const velha = e instanceof ApiError && !!e.code && PEDE_RELER.has(e.code);
      setErro(velha ? MUDARAM : handleApiError(e, 'Não consegui salvar agora. Tente de novo.'));
      if (velha) aoSalvo();
    } finally {
      setSalvando(false);
    }
  };

  return (
    <>
      <Ajustes
        id={ID}
        titulo="Ajustes da sua IA"
        grupos={GRUPOS}
        valores={valores}
        salvos={salvos}
        aoMudar={(chave, valor) => setValores((v) => ({ ...v, [chave]: valor }))}
        aoSalvar={() => void salvar()}
        aoDescartar={() => {
          setValores(salvos);
          setErro('');
          irParaOTitulo();
        }}
        salvando={salvando}
        erro={erro}
      />
      {comPin && (
        <IncluirA99
          vai={comoVai(valores, atual.versao)}
          aoFechar={() => setComPin(false)}
          aoSalvar={(novos) => {
            setComPin(false);
            depoisDeSalvar(valores, novos);
          }}
          aoReler={() => {
            setComPin(false);
            setErro(MUDARAM);
            aoSalvo();
          }}
        />
      )}
    </>
  );
}

function IncluirA99({ vai, aoFechar, aoSalvar, aoReler }: { vai: AjusteDaIa; aoFechar: () => void; aoSalvar: (novos: AjusteDaIa) => void; aoReler: () => void }) {
  const p = usePin(apiIaDoDono.pin);
  const d = useDecisao({ p, aoReler, pedeReler: PEDE_RELER });
  const pronto = p.completo && !p.travado;
  const mandar = () => {
    if (pronto) void d.mandar(() => apiIaDoDono.ajustar({ ...vai, pin: p.pin }), aoSalvar, 'Não consegui salvar agora.');
  };
  return (
    <Quadro titulo="Incluir a venda da 99" botao="Salvar" pronto={pronto} d={d} p={p} aoFechar={aoFechar} aoMandar={mandar} voltarPara={`${ID}-titulo`}>
      <p>A venda da 99 passa a entrar no que as suas IAs leem. A do iFood continua de fora.</p>
      <Dica>O que elas lerem fica com a empresa da IA, pelas regras dela. Confira antes se o seu contrato com a 99 deixa.</Dica>
      <BlocoDoPin p={p} id="ia-pin-99" oQue="Incluir a venda da 99" aoConfirmar={mandar} />
    </Quadro>
  );
}
