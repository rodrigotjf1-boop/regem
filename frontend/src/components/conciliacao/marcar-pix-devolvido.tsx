'use client';

import { useRef, useState } from 'react';
import { handleApiError } from '@/lib/api';
import { apiConciliacao } from '@/lib/api-conciliacao';
import { diaBr, diaComSemana, emReais, type Feito, type Nomeada, type PixAchado } from '@/lib/conciliacao';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { texto2 } from '@/components/ui/lista';
import { Quadro, useEnvio } from './quadro';

// MARCAR UM PIX DEVOLVIDO POR GOLPE (CN-10). O provedor não avisa o Regem: é a pessoa que diz qual pedido voltou e quando. O protótipo
// mostra o recebível já marcado; daqui ele nasce, com o prazo para contestar. Não pede PIN: só registra o que já aconteceu no banco.

const NO_DIA = 'no-dia';

/** Uma opção em linha inteira, com o que a explica embaixo. */
function Opcao({ id, nome, ligada, desligada, aoEscolher, titulo, apoio }: {
  id: string;
  nome: string;
  ligada: boolean;
  desligada?: boolean;
  aoEscolher: () => void;
  titulo: string;
  apoio: string;
}) {
  return (
    <label htmlFor={id} className={`flex min-h-11 items-start gap-3 rounded-md border border-input bg-card px-3 py-2 ${desligada ? 'opacity-70' : 'cursor-pointer'}`}>
      <input id={id} type="radio" name={nome} checked={ligada} disabled={desligada} onChange={aoEscolher} className="mt-0.5 h-5 w-5 flex-none accent-[hsl(var(--primary))]" />
      <span className="min-w-0 break-words">
        <b className="block font-semibold">{titulo}</b>
        <span className={`block text-xs ${texto2}`}>{apoio}</span>
      </span>
    </label>
  );
}

export function MarcarPixDevolvido({ hoje, lojas, aoFechar, aoFeito, aoReler }: {
  hoje: string;
  lojas: readonly Nomeada[];
  aoFechar: () => void;
  aoFeito: (f: Feito) => void;
  aoReler: () => void;
}) {
  const [busca, setBusca] = useState('');
  const [achados, setAchados] = useState<PixAchado[] | null>(null);
  const [procurando, setProcurando] = useState(false);
  const [falhou, setFalhou] = useState('');
  const [pedido, setPedido] = useState<PixAchado | null>(null);
  /** O id da saída no extrato, ou "digo o dia". */
  const [quando, setQuando] = useState('');
  const [dia, setDia] = useState('');
  const ler = useRef(soAMaisNova()).current;
  const envio = useEnvio<Feito>({ mudou: async () => (await apiConciliacao.pix(pedido!.pedido)).pedidos.some((p) => p.id === pedido!.id && p.marcado), aoFeito, aoReler });

  const escolher = (p: PixAchado | null) => {
    setPedido(p);
    setQuando(p && !p.saidas.length ? NO_DIA : '');
    setDia('');
  };
  const procurar = () => {
    if (!busca.trim()) return;
    setProcurando(true);
    setFalhou('');
    escolher(null);
    setAchados(null);
    void ler(
      () => apiConciliacao.pix(busca.trim()),
      (x) => setAchados(x.pedidos),
      (e) => setFalhou(handleApiError(e, 'Não consegui procurar agora. Tente de novo.')),
      () => setProcurando(false),
    );
  };
  const saida = pedido?.saidas.find((s) => s.id === quando);
  const diaServe = !!pedido && dia >= pedido.pagoEm && dia <= hoje;
  const pronto = !!pedido && (!!saida || (quando === NO_DIA && diaServe));
  const loja = (id: string | null) => lojas.find((l) => l.id === id)?.nome;

  return (
    <Quadro
      titulo="Marcar um Pix devolvido"
      botao="Marcar como devolvido"
      pronto={pronto}
      envio={envio}
      aoFechar={aoFechar}
      aoEnviar={() => pedido && void envio.mandar(() => apiConciliacao.marcarGolpe(pedido.id, saida ? { lancamentoId: saida.id } : { devolvidoEm: dia }))}
    >
      <p>
        Use quando o provedor do Pix devolveu um pedido do cardápio porque quem pagou disse ao banco dele que foi golpe. Ele passa a ter uma linha sua, com o prazo para contestar.
      </p>
      <form
        className="space-y-1"
        onSubmit={(e) => {
          e.preventDefault();
          procurar();
        }}
      >
        <Label htmlFor="pix-busca">Número do pedido ou valor pago</Label>
        <div className="flex flex-wrap gap-2">
          <Input id="pix-busca" value={busca} onChange={(e) => setBusca(e.target.value)} maxLength={20} autoComplete="off" placeholder="1187 ou 86,50" className="min-w-0 flex-1 basis-40" />
          <Button type="submit" variant="outline" disabled={!busca.trim() || procurando}>
            {procurando ? 'Procurando…' : 'Procurar'}
          </Button>
        </div>
      </form>
      <div aria-live="polite" className="space-y-4">
        {falhou && (
          <p role="alert" className="break-words rounded-md bg-destructive/10 px-3 py-2">
            {falhou}
          </p>
        )}
        {achados?.length === 0 && <p>Nenhum pedido pago no Pix do cardápio com este número ou este valor.</p>}
        {!!achados?.length && (
          <fieldset className="space-y-2">
            <legend className="mb-1 font-semibold">Qual pedido?</legend>
            {achados.map((p) => (
              <Opcao
                key={p.id}
                id={`pix-${p.id}`}
                nome="pix-pedido"
                ligada={pedido?.id === p.id}
                desligada={p.marcado}
                aoEscolher={() => escolher(p)}
                titulo={`Pedido ${p.pedido} · ${emReais(p.centavos)}`}
                apoio={[`pago em ${diaBr(p.pagoEm, hoje)}`, p.entregueEm ? `entregue em ${diaBr(p.entregueEm, hoje)}` : 'sem o registro da entrega', loja(p.unidadeId), p.marcado && 'já marcado'].filter(Boolean).join(' · ')}
              />
            ))}
          </fieldset>
        )}
      </div>
      {pedido && (
        <fieldset className="space-y-2">
          <legend className="mb-1 font-semibold">Quando o dinheiro saiu?</legend>
          {pedido.saidas.map((s) => (
            <Opcao
              key={s.id}
              id={`saida-${s.id}`}
              nome="pix-saida"
              ligada={quando === s.id}
              aoEscolher={() => setQuando(s.id)}
              titulo={`${emReais(-s.centavos)} · ${diaComSemana(s.dia, hoje)}`}
              apoio={[`conta ${s.conta}`, s.texto].filter(Boolean).join(' · ')}
            />
          ))}
          {pedido.saidas.length > 0 && (
            <Opcao id="saida-no-dia" nome="pix-saida" ligada={quando === NO_DIA} aoEscolher={() => setQuando(NO_DIA)} titulo="Nenhuma dessas" apoio="Digo o dia que o provedor informou." />
          )}
          {!pedido.saidas.length && <p className={texto2}>O extrato não mostra uma saída de {emReais(pedido.centavos)} depois do pagamento.</p>}
          {quando === NO_DIA && (
            <div className="space-y-1">
              <Label htmlFor="pix-dia">O dia em que o Pix foi devolvido</Label>
              <Input id="pix-dia" type="date" min={pedido.pagoEm} max={hoje} value={dia} onChange={(e) => setDia(e.target.value)} />
              {dia && !diaServe && <p role="alert">Escolha um dia entre {diaBr(pedido.pagoEm, hoje)}, quando o pedido foi pago, e hoje.</p>}
            </div>
          )}
        </fieldset>
      )}
    </Quadro>
  );
}
