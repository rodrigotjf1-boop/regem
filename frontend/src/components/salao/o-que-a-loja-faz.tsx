'use client';

import { useId, useState } from 'react';
import { Marca } from '@/components/financeiro/contas/pecas';
import { QuadroDoEnvio } from '@/components/prazos-pessoas/quadro-do-envio';
import { useEnvio } from '@/components/prazos-pessoas/use-envio';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { FiltroSelect, texto2 } from '@/components/ui/lista';
import { apiSalao } from '@/lib/api-regras-do-salao';
import { corpoDasRespostas, formularioDasRespostas, lotacaoEscrita, O_QUE_FAZ, type AbaDoSalao, type LojaNoSalao } from '@/lib/regras-do-salao';
import { toast } from '@/lib/toast';
import { cn } from '@/lib/utils';
import { mudouNoMeio } from './pecas';

// O QUE A LOJA FAZ: cinco respostas, a lotação da licença e a última pintura ou reforma. A lista das placas sai daqui e da cidade da loja.

type DeFora = { voltarPara: string; aoFechar: () => void; aoGravar: (aba: AbaDoSalao) => void; aoReler: () => void };

/** Com mais de uma loja, a pessoa diz de qual está falando. A primeira que ainda não contou vem escolhida. */
export function OQueALojaFaz({ lojas, lojaId, ...resto }: DeFora & { lojas: readonly LojaNoSalao[]; lojaId?: string }) {
  const [qual, setQual] = useState(lojaId ?? (lojas.find((l) => !l.contou) ?? lojas[0])?.id ?? '');
  const loja = lojas.find((l) => l.id === qual) ?? lojas[0];
  // A chave leva a versão: relida depois de alguém mudar, o formulário recomeça do que está gravado.
  return loja ? <Formulario key={`${loja.id}:${loja.versao}`} loja={loja} lojas={lojas} aoEscolher={setQual} {...resto} /> : null;
}

function Formulario({ loja, lojas, voltarPara, aoEscolher, aoFechar, aoGravar, aoReler }: DeFora & { loja: LojaNoSalao; lojas: readonly LojaNoSalao[]; aoEscolher: (id: string) => void }) {
  const id = useId();
  const envio = useEnvio();
  const [f, setF] = useState(() => formularioDasRespostas(loja));
  const lotacao = lotacaoEscrita(f.lotacao);
  const reformaNoFuturo = !!f.reformaEm && f.reformaEm > loja.hoje;

  const enviar = () => {
    if (lotacao === undefined || reformaNoFuturo) return;
    const corpo = { lojaId: loja.id, ...corpoDasRespostas(f), versao: loja.versao };
    void envio.mandar(
      corpo,
      () => apiSalao.responder(corpo),
      (aba) => {
        toast.success(loja.contou ? 'Guardado. A lista já é a nova.' : 'Montada. Agora faltam as fotos.');
        aoGravar(aba);
      },
      (e) => mudouNoMeio(e, { reler: aoReler, aoFechar }),
    );
  };

  return (
    <QuadroDoEnvio
      titulo="O que a loja faz"
      confirmar={loja.contou ? 'Guardar' : 'Montar a lista'}
      pronto={lotacao !== undefined && !reformaNoFuturo}
      voltarPara={voltarPara}
      envio={envio}
      aoFechar={aoFechar}
      aoEnviar={enviar}
    >
      {lojas.length > 1 && <FiltroSelect id={`${id}-loja`} rotulo="Loja" opcoes={lojas.map((l) => ({ v: l.id, rotulo: l.nome }))} valor={loja.id} aoMudar={aoEscolher} />}
      <fieldset className="space-y-2">
        <legend className="sr-only">O que a {loja.nome} faz</legend>
        {O_QUE_FAZ.map((x) => (
          <Marca key={x.id} id={`${id}-${x.id}`} marcada={f[x.id]} aoMudar={(v) => setF((a) => ({ ...a, [x.id]: v }))}>
            {x.nome}
          </Marca>
        ))}
      </fieldset>
      <p className={`break-words ${texto2}`}>Eu monto a lista pela sua cidade e por estas respostas.</p>
      <div className="space-y-1">
        <Label htmlFor={`${id}-lotacao`}>Quantas pessoas a licença permite</Label>
        <Input
          id={`${id}-lotacao`}
          inputMode="numeric"
          autoComplete="off"
          maxLength={5}
          value={f.lotacao}
          onChange={(e) => setF((a) => ({ ...a, lotacao: e.target.value }))}
          aria-invalid={lotacao === undefined || undefined}
          aria-describedby={`${id}-lotacao-dica`}
          className="max-w-40"
        />
        <p id={`${id}-lotacao-dica`} className={cn('break-words text-xs', lotacao === undefined ? 'font-semibold text-destructive' : texto2)}>
          {lotacao === undefined ? 'Escreva um número de 1 a 50.000, sem ponto.' : 'Está na licença dos bombeiros. Pode deixar em branco e dizer depois.'}
        </p>
      </div>
      <div className="space-y-1">
        <Label htmlFor={`${id}-reforma`}>A última pintura ou reforma</Label>
        <Input
          id={`${id}-reforma`}
          type="date"
          max={loja.hoje}
          value={f.reformaEm}
          onChange={(e) => setF((a) => ({ ...a, reformaEm: e.target.value }))}
          aria-invalid={reformaNoFuturo || undefined}
          aria-describedby={`${id}-reforma-dica`}
          className="min-w-0 max-w-56"
        />
        <p id={`${id}-reforma-dica`} className={cn('break-words text-xs', reformaNoFuturo ? 'font-semibold text-destructive' : texto2)}>
          {reformaNoFuturo ? 'Diga quando a reforma terminar: o dia não pode ser depois de hoje.' : 'As fotos de antes dela pedem outra: a placa pode ter saído do lugar. Em branco se não houve.'}
        </p>
      </div>
    </QuadroDoEnvio>
  );
}
