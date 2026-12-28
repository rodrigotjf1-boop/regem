'use client';

import { useId, useState } from 'react';
import { camposDaPergunta, respostaDaPergunta, type CamposDaResposta, type FaltaDizer, type MedidaNaTela, type Pergunta, type RespostaPronta } from '@/lib/diferencas-da-entrega';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { InputMoeda } from '@/components/ui/input-moeda';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { texto2 } from '@/components/ui/lista';
import { BOTAO_DO_PE, Marca } from '@/components/financeiro/contas/pecas';

// O QUE SÓ A PESSOA SABE DIZER de uma diferença: quanto a nota cobrou, quantas não servem, o preço da nota e de quem veio. A pergunta que
// falta abre pronta para responder, porque sem ela não há valor para cobrar; a respondida mostra o que foi dito, e "Mudar" abre de novo. Uma
// resposta por vez: quem confere a quantidade, o preço e o que cada uma muda é o servidor.

const NO_CAMPO: Readonly<Record<Exclude<FaltaDizer, 'fornecedor'>, string>> = { nota: 'Ou escreva o que está na nota', quantas: 'Quantas não servem', preco: 'O preço na nota' };
const LARGO = 'h-auto min-h-11 w-full justify-start whitespace-normal text-left';

export function ResponderAPergunta({ p, medidas, fornecedores, versao, ocupado, guardando, aoResponder, aoCancelar }: {
  p: Pergunta;
  medidas: readonly MedidaNaTela[];
  fornecedores: readonly { id: string; nome: string }[];
  versao: number;
  /** Algum passo da gaveta está em curso; `guardando`: é o desta resposta. */
  ocupado: boolean;
  guardando: boolean;
  aoResponder: (corpo: RespostaPronta) => void;
  /** Só na que a pessoa abriu para mudar, e na opcional. */
  aoCancelar?: () => void;
}) {
  const base = useId();
  const idDoCampo = `${base}-campo`;
  const [c, setC] = useState<CamposDaResposta>(() => camposDaPergunta(p, medidas));
  const [erro, setErro] = useState('');
  const mudar = (novo: Partial<CamposDaResposta>) => {
    setC((antes) => ({ ...antes, ...novo }));
    setErro('');
  };
  function responder(campos: CamposDaResposta) {
    const r = respostaDaPergunta(p.falta, campos, versao);
    if ('corpo' in r) return aoResponder(r.corpo);
    setErro(r.erro);
    document.getElementById(idDoCampo)?.focus();
  }

  if (p.falta === 'fornecedor' && !fornecedores.length)
    return <p className={`break-words text-sm ${texto2}`}>Quem vê o cadastro de fornecedores responde aqui.</p>;
  const descrito = [erro ? `${base}-erro` : '', p.proposta ? `${base}-conta` : ''].filter(Boolean).join(' ') || undefined;
  return (
    <form className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (!ocupado) responder({ ...c, igual: '' });
      }}>
      {p.respostas.length > 0 && (
        <div className="space-y-2" role="group" aria-label={p.titulo}>
          {p.outras > 0 && (
            <Marca id={`${base}-todas`} marcada={c.paraTodas} aoMudar={(paraTodas) => mudar({ paraTodas })}>
              {p.outras === 1 ? 'A mesma resposta vale para a outra desta entrega' : `A mesma resposta vale para as outras ${p.outras} desta entrega`}
            </Marca>
          )}
          {p.respostas.map((r) => (
            <Button key={r.vale} type="button" variant="outline" className={LARGO} disabled={ocupado} onClick={() => responder({ ...c, igual: r.vale })}>{r.nome}</Button>
          ))}
        </div>
      )}
      {p.proposta && <p id={`${base}-conta`} className={`break-words text-sm ${texto2}`}>{p.proposta.frase}</p>}
      <div className="flex flex-wrap items-end gap-2">
        {p.falta === 'fornecedor' ? (
          <div className="min-w-0 flex-1 basis-56 space-y-1.5">
            <Label htmlFor={idDoCampo}>O fornecedor</Label>
            <Select id={idDoCampo} value={c.fornecedorId} aria-describedby={descrito} aria-invalid={erro ? true : undefined} onChange={(e) => mudar({ fornecedorId: e.target.value })}>
              <option value="">Escolha</option>
              {fornecedores.map((f) => <option key={f.id} value={f.id}>{f.nome}</option>)}
            </Select>
          </div>
        ) : (
          <>
            <div className="min-w-0 space-y-1.5">
              <Label htmlFor={idDoCampo} className="block break-words">{NO_CAMPO[p.falta]}</Label>
              {p.falta === 'preco' ? (
                <InputMoeda id={idDoCampo} value={c.preco} onChange={(preco) => mudar({ preco })} descritoPor={descrito} className="w-36" />
              ) : (
                <Input id={idDoCampo} value={c.quanto} onChange={(e) => mudar({ quanto: e.target.value })} inputMode="decimal" autoComplete="off" maxLength={12}
                  aria-invalid={erro ? true : undefined} aria-describedby={descrito} className="w-28 font-mono" />
              )}
            </div>
            {medidas.length > 1 ? (
              <div className="min-w-0 flex-1 basis-40 space-y-1.5">
                <Label htmlFor={`${base}-em`}>{p.falta === 'preco' ? 'Preço de cada' : 'Contando em'}</Label>
                <Select id={`${base}-em`} value={c.em} onChange={(e) => mudar({ em: e.target.value as CamposDaResposta['em'] })}>
                  {medidas.map((m) => <option key={m.em} value={m.em}>{m.nome}</option>)}
                </Select>
              </div>
            ) : (
              <span className="min-w-0 break-words pb-2.5 text-sm">{medidas[0]?.nome}</span>
            )}
          </>
        )}
      </div>
      {erro && <p id={`${base}-erro`} role="alert" className="break-words text-sm font-semibold text-destructive">{erro}</p>}
      <span className="flex flex-wrap justify-end gap-2">
        {aoCancelar && <Button type="button" variant="outline" className={BOTAO_DO_PE} disabled={ocupado} onClick={aoCancelar}>Cancelar</Button>}
        <Button type="submit" className={BOTAO_DO_PE} disabled={ocupado}>{guardando ? 'Guardando…' : 'Guardar'}</Button>
      </span>
    </form>
  );
}

/** A pergunta fechada: o que já foi dito, ou o que falta saber, e o botão que abre. */
export function PerguntaFechada({ p, podeResponder, ocupado, aoAbrir }: { p: Pergunta; podeResponder: boolean; ocupado: boolean; aoAbrir: () => void }) {
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <span className="min-w-0 flex-1 basis-56 break-words">
        <b className="block">{p.dita ?? p.titulo}</b>
        {!p.dita && <span className={`block ${texto2}`}>{p.texto}</span>}
      </span>
      {p.responde && podeResponder && (
        <Button type="button" variant="outline" size="sm" className="bg-card" disabled={ocupado} aria-label={`${p.dita ? 'Mudar' : 'Dizer'}: ${p.titulo}`} onClick={aoAbrir}>
          {p.dita ? 'Mudar' : 'Dizer'}
        </Button>
      )}
    </div>
  );
}
