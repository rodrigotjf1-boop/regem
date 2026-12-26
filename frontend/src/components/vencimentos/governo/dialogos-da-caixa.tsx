'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { Plus } from 'lucide-react';
import { apiGoverno, type CaixaAberta, type ItemDoRelatorio, type ResultadoDaOlhada } from '@/lib/api-governo';
import { itemPronto, itensDoCorpo, itensNaTela, noMeio, quemE, type ItemNaTela } from '@/lib/governo';
import { toast } from '@/lib/toast';
import { uuid } from '@/lib/uuid';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { texto2 } from '@/components/ui/lista';
import { Select } from '@/components/ui/select';
import { Marca } from '@/components/financeiro/contas/pecas';
import { Escolhas, Janela, useEnvio } from './pecas';

// "JÁ OLHEI" E "JÁ LI O RELATÓRIO" (CG-6 e CG-11). O que se guarda é a palavra de quem olhou: nada novo, abriu, ou falta alguém abrir. Com o
// prazo que a mensagem dá, o Regem abre a tarefa. Do relatório do Banco Central ficam só o banco, o tipo e desde quando, sem os saldos.

type PropsDaOlhada = {
  c: CaixaAberta;
  aoFechar: () => void;
  /** A caixa como o servidor devolveu, ou `null` quando é só para ler de novo. */
  aoMudar: (c: CaixaAberta | null) => void;
};
const ANOTADO = 'Anotado: olhada hoje. O próximo lembrete foi refeito.';

export function JaOlhei({ c, aoFechar, aoMudar }: PropsDaOlhada) {
  const id = useId();
  const envio = useEnvio(() => aoMudar(null));
  const chave = useRef(uuid()).current;
  const [resultado, setResultado] = useState<ResultadoDaOlhada>('nada');
  const [prazo, setPrazo] = useState('');
  const abriu = resultado === 'abri';
  return (
    <Janela
      titulo={`Já olhei: ${noMeio(c.nome)}`}
      botao="Anotar"
      pronto={!abriu || !prazo || prazo >= c.hoje}
      envio={envio}
      aoFechar={aoFechar}
      aoEnviar={() =>
        void envio.mandar(
          () => apiGoverno.olhada(c.caixa, { chave, resultado, prazo: abriu && prazo ? prazo : undefined }),
          (r) => {
            toast.success(resultado === 'outro_abre' ? 'Anotado: há mensagem, e falta abrir.' : ANOTADO);
            aoMudar(r.caixa);
          },
        )
      }
    >
      <Escolhas<ResultadoDaOlhada>
        legenda="O que tinha"
        opcoes={[
          { v: 'nada', rotulo: 'Nada novo' },
          { v: 'abri', rotulo: 'Tinha mensagem e eu abri' },
          ...(c.outroAbre ? [{ v: 'outro_abre' as const, rotulo: `Tinha mensagem; ${quemE(c.outroAbre.quem, c.outroAbre.nome)} abre` }] : []),
        ]}
        valor={resultado}
        aoMudar={setResultado}
      />
      {abriu && (
        <div className="space-y-1">
          <Label htmlFor={id}>Até quando a mensagem dá de prazo (opcional)</Label>
          <Input id={id} type="date" value={prazo} min={c.hoje} onChange={(e) => setPrazo(e.target.value)} aria-describedby={`${id}-dica`} className="max-w-52" />
          <p id={`${id}-dica`} className={`text-xs ${texto2}`}>
            Com o prazo, o Regem abre a tarefa e lembra antes. Não responde ao governo.
          </p>
        </div>
      )}
    </Janela>
  );
}

const NOVO: ItemNaTela = { especie: 'conta', banco: '', tipo: '', desde: '', conhecida: true };

export function JaLiORelatorio({ c, antes, aoFechar, aoMudar }: PropsDaOlhada & { antes: readonly ItemDoRelatorio[] }) {
  const envio = useEnvio(() => aoMudar(null));
  const chave = useRef(uuid()).current;
  const guardados = useRef(itensNaTela(antes)).current;
  const [dito, setDito] = useState<'nada' | 'estranho'>('nada');
  // Cada linha tem a chave dela: tirar uma do meio não troca o texto das outras.
  const [linhas, setLinhas] = useState(() => guardados.map((i) => ({ k: uuid(), i })));
  const [nova, setNova] = useState<string | null>(null);
  const campoNovo = useRef<HTMLInputElement>(null);
  const incluir = useRef<HTMLButtonElement>(null);
  // O campo só existe depois do desenho: o foco espera por ele.
  useEffect(() => {
    if (nova) campoNovo.current?.focus();
  }, [nova]);

  const itens = linhas.map((l) => l.i);
  const desconhecida = itens.some((i) => !i.conhecida);
  const resultado = desconhecida ? 'estranho' : dito;
  const mudar = (k: string, com: Partial<ItemNaTela>) => setLinhas((ls) => ls.map((l) => (l.k === k ? { ...l, i: { ...l.i, ...com } } : l)));

  return (
    <Janela
      titulo="Já li o relatório"
      botao="Anotar"
      pronto={itens.every(itemPronto)}
      envio={envio}
      aoFechar={aoFechar}
      aoEnviar={() =>
        void envio.mandar(
          () => apiGoverno.relatorio({ chave, resultado, itens: itensDoCorpo(itens, guardados) }),
          (r) => {
            toast.success(ANOTADO);
            aoMudar(r.caixa);
          },
        )
      }
    >
      <Escolhas<'nada' | 'estranho'>
        legenda="O que tinha"
        opcoes={[
          { v: 'nada', rotulo: 'Nada estranho' },
          { v: 'estranho', rotulo: 'Uma conta ou dívida que não conheço' },
        ]}
        valor={resultado}
        aoMudar={setDito}
      />
      {resultado === 'estranho' && (
        <p className={texto2}>
          {desconhecida && 'Há uma marcada como "não conheço" na lista. '}Depois de anotar, a ficha mostra o que fazer, com o BC Protege+.
        </p>
      )}
      <fieldset className="space-y-3">
        <legend className="mb-1 font-semibold">As contas e as dívidas do relatório (opcional)</legend>
        <p className={texto2}>Só o banco, o tipo e desde quando. Os saldos não entram.</p>
        {linhas.map(({ k, i }, n) => (
          <Linha
            key={k}
            i={i}
            n={n + 1}
            hoje={c.hoje}
            campo={k === nova ? campoNovo : undefined}
            aoMudar={(com) => mudar(k, com)}
            aoTirar={() => {
              setLinhas((ls) => ls.filter((l) => l.k !== k));
              incluir.current?.focus();
            }}
          />
        ))}
        <Button
          ref={incluir}
          type="button"
          size="sm"
          variant="outline"
          onClick={() => {
            const k = uuid();
            setLinhas((ls) => [...ls, { k, i: NOVO }]);
            setNova(k);
          }}
        >
          <Plus className="mr-1 h-4 w-4" aria-hidden="true" />
          Incluir uma conta ou dívida
        </Button>
        {!itens.every(itemPronto) && <p className={texto2}>Falta o banco ou o tipo em uma delas.</p>}
      </fieldset>
    </Janela>
  );
}

function Linha({
  i,
  n,
  hoje,
  campo,
  aoMudar,
  aoTirar,
}: {
  i: ItemNaTela;
  n: number;
  hoje: string;
  campo?: React.RefObject<HTMLInputElement | null>;
  aoMudar: (com: Partial<ItemNaTela>) => void;
  aoTirar: () => void;
}) {
  const id = useId();
  return (
    <div role="group" aria-label={i.banco.trim() || `Linha ${n}`} className="space-y-3 rounded-md border border-border p-3">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <Label htmlFor={`${id}-especie`}>O que é</Label>
          <Select id={`${id}-especie`} value={i.especie} onChange={(e) => aoMudar({ especie: e.target.value as ItemNaTela['especie'] })}>
            <option value="conta">Conta</option>
            <option value="divida">Dívida</option>
          </Select>
        </div>
        <div className="space-y-1">
          <Label htmlFor={`${id}-banco`}>Banco</Label>
          <Input id={`${id}-banco`} ref={campo} value={i.banco} maxLength={80} autoComplete="off" onChange={(e) => aoMudar({ banco: e.target.value })} />
        </div>
        <div className="space-y-1">
          <Label htmlFor={`${id}-tipo`}>Tipo</Label>
          <Input
            id={`${id}-tipo`}
            value={i.tipo}
            maxLength={80}
            autoComplete="off"
            placeholder={i.especie === 'divida' ? 'Por exemplo: capital de giro' : 'Por exemplo: conta corrente'}
            onChange={(e) => aoMudar({ tipo: e.target.value })}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor={`${id}-desde`}>Desde (opcional)</Label>
          <Input id={`${id}-desde`} type="date" value={i.desde} max={hoje} onChange={(e) => aoMudar({ desde: e.target.value })} />
        </div>
      </div>
      <Marca id={`${id}-nao`} marcada={!i.conhecida} aoMudar={(v) => aoMudar({ conhecida: !v })}>
        Não conheço
      </Marca>
      <Button type="button" size="sm" variant="outline" onClick={aoTirar} aria-label={`Tirar da lista: ${i.banco.trim() || `linha ${n}`}`}>
        Tirar da lista
      </Button>
    </div>
  );
}
