'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { texto2 } from '@/components/ui/lista';
import { Dialogo } from '@/components/ui/sobreposto';
import { apiConferenciaFiscal, codigoDaRecusa } from '@/lib/api-conferencia-fiscal';
import {
  CAMPOS,
  ROTULO_DO_CAMPO,
  corpoDasRespostas,
  faltaNaResposta,
  respostasPossiveis,
  type ContadorDaEmpresa,
  type Marcada,
  type Perguntado,
  type Resposta,
} from '@/lib/conferencia-fiscal';
import { hojeNaLoja } from '@/lib/hoje-na-loja';
import { toast } from '@/lib/toast';
import { CampoDoCodigo } from './campo-do-codigo';
import { DePara } from './de-para';
import { Faixa } from './faixa';
import { useEnvio } from './use-envio';

/** "O que o contador respondeu?", produto por produto. Guarda a resposta; corrigir é outro passo, com o PIN. */
export function DialogoResposta({ perguntados: doServidor, contador, aoFechar, aoMudar, voltarPara }: {
  perguntados: Perguntado[];
  contador: ContadorDaEmpresa | null;
  aoFechar: () => void;
  aoMudar: () => void;
  voltarPara: string;
}) {
  const [perguntados] = useState(doServidor);
  const um = perguntados.length === 1;
  // Um só: a primeira resposta possível já vem marcada. Vários: cada um começa em "Ainda não respondeu", e só vai o que foi marcado.
  const [marcadas, setMarcadas] = useState<ReadonlyMap<string, Marcada>>(
    () => new Map(perguntados.map((p) => [p.id, { resposta: um ? respostasPossiveis(p)[0].valor : '', codigos: {}, observacao: '' }])),
  );
  const [hoje] = useState(() => hojeNaLoja());
  const [dia, setDia] = useState(hoje);
  const [pedirNome, setPedirNome] = useState(!!contador && !contador.nome);
  const [quem, setQuem] = useState('');
  const envio = useEnvio(aoMudar, aoFechar);

  const mudar = (id: string, nova: Partial<Marcada>) =>
    setMarcadas((m) => new Map(m).set(id, { ...m.get(id)!, ...nova }));
  const respostas = corpoDasRespostas(perguntados, marcadas);
  const nome = quem.trim();
  const pronto = !!respostas && !!dia && dia <= hoje && (!pedirNome || nome.length >= 2) && !envio.enviando;

  const guardar = () => {
    if (!pronto || !respostas) return;
    void envio.enviar(() => apiConferenciaFiscal.responder({ respondidoEm: dia, ...(pedirNome ? { contador: nome } : {}), respostas }), {
      avisar: (r) => toast.success(r.mensagem, 6000),
      aoDarCerto: aoFechar,
      // O contador saiu do cadastro (ou a tela não o leu): o campo do nome aparece, com a frase do servidor.
      tratar: (e) => {
        if (codigoDaRecusa(e) === 'FALTA_O_NOME') setPedirNome(true);
        return false;
      },
    });
  };
  const n = respostas?.length ?? 0;

  return (
    <Dialogo
      titulo="O que o contador respondeu?"
      aoFechar={aoFechar}
      fecharNoFundo={false}
      voltarPara={voltarPara}
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar} disabled={envio.enviando}>
            Voltar
          </Button>
          <Button type="button" className="h-auto min-h-11 whitespace-normal" onClick={guardar} disabled={!pronto}>
            {envio.enviando ? 'Guardando…' : um || n === 1 ? 'Guardar a resposta' : n ? `Guardar ${n} respostas` : 'Guardar as respostas'}
          </Button>
        </>
      }
    >
      <div className="space-y-4 text-sm">
        {perguntados.map((p) => (
          <RespostaDoProduto key={p.id} p={p} m={marcadas.get(p.id)!} um={um} mudar={(nova) => mudar(p.id, nova)} />
        ))}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <Label htmlFor="resposta-dia">Quando ele respondeu</Label>
            <Input id="resposta-dia" type="date" value={dia} max={hoje} onChange={(e) => setDia(e.target.value)} />
          </div>
          {pedirNome && (
            <div className="space-y-1">
              <Label htmlFor="resposta-quem">Quem respondeu</Label>
              <Input id="resposta-quem" value={quem} onChange={(e) => setQuem(e.target.value)} maxLength={120} autoComplete="off" />
            </div>
          )}
        </div>
        <p className={texto2}>A resposta fica guardada, e nada muda no produto agora. Corrigir é o passo seguinte, com o PIN.</p>
        {envio.erro && <Faixa tom="critico" texto={envio.erro} alerta />}
      </div>
    </Dialogo>
  );
}

function RespostaDoProduto({ p, m, um, mudar }: { p: Perguntado; m: Marcada; um: boolean; mudar: (nova: Partial<Marcada>) => void }) {
  const falta = faltaNaResposta(m);
  const opcoes: { valor: Resposta | ''; rotulo: string }[] = [
    ...(um ? [] : [{ valor: '' as const, rotulo: 'Ainda não respondeu' }]),
    ...respostasPossiveis(p),
  ];
  return (
    <fieldset className="min-w-0 space-y-3 rounded-md border border-input p-3" data-resposta-de={p.id}>
      <legend className="max-w-full break-words px-1 font-semibold">{p.nome}</legend>
      <DePara mudancas={p.proposta} />
      <div className="space-y-1">
        {opcoes.map((o) => (
          <label key={o.valor || 'nada'} className="flex min-h-11 cursor-pointer items-center gap-3">
            <input
              type="radio"
              name={`resposta-${p.id}`}
              className="h-5 w-5 flex-none accent-primary"
              checked={m.resposta === o.valor}
              onChange={() => mudar({ resposta: o.valor })}
            />
            <span>{o.rotulo}</span>
          </label>
        ))}
      </div>
      {m.resposta === 'outro' && (
        <div className="space-y-3">
          <p>O código que ficar em branco continua como está no cadastro.</p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {CAMPOS.map((campo) => (
              <CampoDoCodigo
                key={campo}
                id={`resposta-${p.id}-${campo}`}
                campo={campo}
                rotulo={ROTULO_DO_CAMPO[campo]}
                valor={m.codigos[campo] ?? ''}
                emBranco="Continua como está"
                aoMudar={(v) => mudar({ codigos: { ...m.codigos, [campo]: v } })}
              />
            ))}
          </div>
          {falta && <p className="font-semibold">{falta}</p>}
        </div>
      )}
      {m.resposta !== '' && (
        <div className="space-y-1">
          <Label htmlFor={`resposta-${p.id}-obs`}>Observação (opcional)</Label>
          <Input id={`resposta-${p.id}-obs`} value={m.observacao} onChange={(e) => mudar({ observacao: e.target.value })} maxLength={500} autoComplete="off" />
        </div>
      )}
    </fieldset>
  );
}
