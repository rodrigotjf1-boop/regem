'use client';

import { useId, useRef, useState } from 'react';
import { handleApiError } from '@/lib/api';
import { apiPrazos } from '@/lib/api-prazos-pessoas';
import type { OndeFica, PropostaDePiso } from '@/lib/prazos-pessoas';
import { BOTAO_DO_PE, Marca } from '@/components/financeiro/contas/pecas';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { texto2 } from '@/components/ui/lista';
import { Dialogo } from '@/components/ui/sobreposto';
import { Faixa, LinkDoRegem } from './pecas';

// ANOTAR O PISO QUE A CONVENÇÃO DIZ: o piso tem um lugar só no Regem, em Pessoas › Contratação › Ajustes, e aqui é a mesma gravação de lá, uma
// loja por vez. A que não gravou fica escrita na tela, e tocar de novo só repete a que faltou: a rota devolve o que já existe em vez de somar.

export function PisoDaConvencao({
  funcao,
  proposta: p,
  onde,
  voltarPara,
  aoFechar,
  aoGravar,
}: {
  funcao: string;
  proposta: PropostaDePiso;
  onde: OndeFica;
  voltarPara: string;
  aoFechar: () => void;
  /** `todas`: gravou em todas as marcadas. Sem isso o diálogo continua, com o que faltou. */
  aoGravar: (todas: boolean) => void;
}) {
  const base = useId();
  /** Qual das opções: dois nomes podem ter o mesmo valor. */
  const [qual, setQual] = useState<number | null>(p.opcoes.length === 1 ? 0 : null);
  const [desde, setDesde] = useState(p.vigenciaInicio ?? '');
  const [lojas, setLojas] = useState<string[]>(p.lojas.map((l) => l.id));
  const [feitas, setFeitas] = useState<string[]>([]);
  const [erros, setErros] = useState<{ loja: string; msg: string }[]>([]);
  const [falta, setFalta] = useState('');
  const [enviando, setEnviando] = useState(false);
  const ocupado = useRef(false);
  const comecou = feitas.length > 0;

  const enviar = async () => {
    if (ocupado.current) return;
    const quais = p.lojas.filter((l) => lojas.includes(l.id) && !feitas.includes(l.id));
    const oQueFalta = qual === null ? 'Escolha qual é o piso.' : !desde ? 'Diga desde quando ele vale.' : quais.length ? '' : 'Marque ao menos uma loja.';
    setFalta(oQueFalta);
    if (oQueFalta || qual === null) return;
    ocupado.current = true;
    setEnviando(true);
    setErros([]);
    const certas: string[] = [];
    const erradas: { loja: string; msg: string }[] = [];
    for (const l of quais) {
      try {
        await apiPrazos.guardarPiso(l.id, { funcaoId: p.funcaoId, valorMes: p.opcoes[qual].valorMes.toFixed(2), vigenciaInicio: desde, fonte: p.fonte });
        certas.push(l.id);
      } catch (e) {
        erradas.push({ loja: l.nome, msg: handleApiError(e, 'Não deu para gravar agora.') });
      }
    }
    ocupado.current = false;
    setEnviando(false);
    setFeitas((x) => [...x, ...certas]);
    setErros(erradas);
    if (certas.length || !erradas.length) aoGravar(!erradas.length);
  };

  return (
    <Dialogo
      titulo={`Anotar o piso: ${funcao}`}
      aoFechar={aoFechar}
      voltarPara={voltarPara}
      fecharNoFundo={false}
      rodape={
        <>
          <Button type="button" variant="outline" disabled={enviando} onClick={aoFechar}>
            Voltar
          </Button>
          <Button type="button" className={BOTAO_DO_PE} disabled={enviando} onClick={() => void enviar()}>
            {enviando ? 'Um instante…' : erros.length ? 'Tentar de novo' : 'Anotar o piso'}
          </Button>
        </>
      }
    >
      <div className="space-y-4 text-sm">
        <p className="break-words focus:outline-none" tabIndex={-1} data-foco-inicial>
          {p.frase}
        </p>
        {p.opcoes.length > 1 ? (
          <fieldset className="min-w-0 space-y-2" disabled={comecou}>
            <legend className="mb-1 font-bold">Qual é o piso da loja?</legend>
            {p.opcoes.map((o, i) => (
              <label key={i} htmlFor={`${base}-opcao-${i}`} className="flex min-h-11 cursor-pointer items-start gap-3 rounded-md border border-input bg-card p-3">
                <input
                  id={`${base}-opcao-${i}`}
                  type="radio"
                  name={`${base}-valor`}
                  checked={qual === i}
                  onChange={() => setQual(i)}
                  className="mt-0.5 h-5 w-5 flex-none accent-[hsl(var(--primary))]"
                />
                <span className="min-w-0">
                  <b className="font-mono">{o.texto}</b>
                  <span className={`block break-words ${texto2}`}>{o.nota}</span>
                </span>
              </label>
            ))}
            <p className={`break-words text-xs ${texto2}`}>Se a loja pode usar o piso especial, quem diz é a contabilidade.</p>
          </fieldset>
        ) : (
          <p className="break-words">
            Piso: <b className="font-mono">{p.opcoes[0]?.texto}</b> <span className={texto2}>({p.opcoes[0]?.nota})</span>
          </p>
        )}
        <div className="space-y-1">
          <Label htmlFor={`${base}-desde`}>Vale desde</Label>
          <Input id={`${base}-desde`} type="date" value={desde} disabled={comecou} onChange={(e) => setDesde(e.target.value)} aria-describedby={`${base}-desde-dica`} className="min-w-0 max-w-56" />
          <p id={`${base}-desde-dica`} className={`break-words text-xs ${texto2}`}>
            {p.vigenciaInicio ? 'É a data que a convenção dá. Confira.' : 'A convenção não diz desde quando: escolha o dia.'}
          </p>
        </div>
        {p.lojas.length > 1 ? (
          <fieldset className="min-w-0 space-y-2">
            <legend className="mb-1 font-bold">Em quais lojas</legend>
            {p.lojas.map((l) =>
              feitas.includes(l.id) ? (
                <p key={l.id} className="rounded-md border border-ok bg-ok/10 p-3 font-semibold">
                  {l.nome}: anotado
                </p>
              ) : (
                <Marca key={l.id} id={`${base}-loja-${l.id}`} marcada={lojas.includes(l.id)} aoMudar={(sim) => setLojas((x) => (sim ? [...x, l.id] : x.filter((y) => y !== l.id)))}>
                  {l.nome}
                </Marca>
              ),
            )}
          </fieldset>
        ) : (
          <p className="break-words">
            Loja: <b>{p.lojas[0]?.nome}</b>
          </p>
        )}
        <p className="break-words">
          Fica anotado em <LinkDoRegem onde={onde} />, com a fonte: {p.fonte}. Nenhum salário muda.
        </p>
        {falta && (
          <p role="alert" className="break-words font-semibold text-destructive">
            {falta}
          </p>
        )}
        {erros.length > 0 && (
          <Faixa tom="crit" titulo={p.lojas.length > 1 ? 'Não gravou em todas' : 'Não gravou'} aoVivo>
            <ul className="mt-1 space-y-1">
              {erros.map((e) => (
                <li key={e.loja}>
                  {e.loja}: {e.msg}
                </li>
              ))}
            </ul>
          </Faixa>
        )}
      </div>
    </Dialogo>
  );
}
