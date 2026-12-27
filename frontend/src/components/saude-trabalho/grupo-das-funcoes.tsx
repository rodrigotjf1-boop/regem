'use client';

import { useId, useState } from 'react';
import { apiSaude } from '@/lib/api-saude-trabalho';
import { plural } from '@/lib/prazos-pessoas';
import { LIMITES, type FuncaoNaTela, type FuncoesNaTela, type Grupo, type GrupoParaMudar } from '@/lib/saude-trabalho';
import { toast } from '@/lib/toast';
import { useLeitura } from '@/components/financeiro/contas/leitura';
import { LinkDoRegem } from '@/components/prazos-pessoas/pecas';
import { useEnvio } from '@/components/prazos-pessoas/use-envio';
import { texto2 } from '@/components/ui/lista';
import { Select } from '@/components/ui/select';
import { GavetaDeEditar, Lido } from './gaveta-de-editar';
import { Dica } from './pecas';

// O GRUPO DE CADA FUNÇÃO (SST-3), só do presidente: a função que ninguém ligou a um grupo aparece como "falta dizer o grupo", nunca com um
// palpite. Vão só as que mudaram; as outras ficam como estão.

const FUNCOES = { texto: 'Cadastros › Funções', rota: '/cadastros' };

function UmaFuncao({ f, dito, grupos, id, aoMudar }: { f: FuncaoNaTela; dito: Grupo | undefined; grupos: readonly GrupoParaMudar[]; id: string; aoMudar: (g: Grupo | undefined) => void }) {
  return (
    <li className="grid grid-cols-1 items-center gap-x-4 gap-y-1 py-3 first:pt-0 last:pb-0 sm:grid-cols-[minmax(0,1fr)_minmax(0,15rem)]">
      <label htmlFor={id} className="min-w-0 break-words">
        <b className="block">{f.nome}</b>
        <span className={`text-xs ${texto2}`}>{f.pessoas ? plural(f.pessoas, 'pessoa', 'pessoas') : 'Ninguém hoje'}</span>
      </label>
      <Select id={id} value={dito ?? f.grupo ?? ''} onChange={(e) => aoMudar((e.target.value || undefined) as Grupo | undefined)}>
        {/* Dito uma vez, o grupo muda para outro, e não volta a ficar em branco. */}
        {!f.grupo && <option value="">Falta dizer o grupo</option>}
        {grupos.map((g) => (
          <option key={g.grupo} value={g.grupo}>
            {g.nome}
          </option>
        ))}
      </Select>
    </li>
  );
}

export function GrupoDasFuncoes({ voltarPara, aoFechar, aoMudar }: { voltarPara: string; aoFechar: () => void; aoMudar: () => void }) {
  const id = useId();
  const envio = useEnvio();
  const leitura = useLeitura<FuncoesNaTela>(apiSaude.funcoes, 0, 'Não consegui ler as funções agora. Nada mudou.');
  const [ditos, setDitos] = useState<Record<string, Grupo | undefined>>({});
  const lidas = leitura.l.tipo === 'ok' ? leitura.l.v.funcoes : [];
  const mudam = lidas.flatMap(({ id: funcao, grupo }) => {
    const novo = ditos[funcao];
    return novo && novo !== grupo ? [{ id: funcao, grupo: novo }] : [];
  });

  const salvar = () => {
    const funcoes = mudam.slice(0, LIMITES.funcoesPorVez);
    if (!funcoes.length) return;
    void envio.mandar(
      { funcoes },
      () => apiSaude.dizerOGrupo({ funcoes }),
      (r) => {
        toast.success(r.repetido ? 'Já estava salvo.' : `Salvo: ${plural(r.gravadas, 'função', 'funções')}.`);
        aoMudar();
        if (mudam.length > funcoes.length) leitura.trocar(r);
        else aoFechar();
      },
      (e) => {
        // Uma função saiu do cadastro: a lista de agora entra no lugar, e o que a pessoa escolheu das outras fica.
        if (e.status === 404) leitura.carregar();
        return false;
      },
    );
  };

  return (
    <GavetaDeEditar
      titulo="O grupo de cada função"
      media
      voltarPara={voltarPara}
      envio={envio}
      porSalvar={mudam.length ? plural(mudam.length, 'função mudada', 'funções mudadas') : ''}
      pronto={mudam.length > 0}
      aoFechar={aoFechar}
      aoSalvar={salvar}
    >
      <Dica>O grupo diz de quanto em quanto tempo é o exame, qual máquina pede treino e qual equipamento a pessoa recebe.</Dica>
      <Lido leitura={leitura}>
        {({ funcoes, grupos }) => {
          const lista = (l: readonly FuncaoNaTela[]) => (
            <ul className="divide-y divide-border">
              {l.map((f) => (
                <UmaFuncao key={f.id} f={f} dito={ditos[f.id]} grupos={grupos} id={`${id}-${f.id}`} aoMudar={(g) => setDitos((a) => ({ ...a, [f.id]: g }))} />
              ))}
            </ul>
          );
          const comGente = funcoes.filter((f) => f.pessoas > 0);
          const semGente = funcoes.filter((f) => !f.pessoas);
          if (!funcoes.length)
            return (
              <p className="break-words">
                Nenhuma função ainda. Crie em <LinkDoRegem onde={FUNCOES} />.
              </p>
            );
          return (
            <fieldset disabled={envio.enviando} className="min-w-0 space-y-4">
              <legend className="sr-only">O grupo de cada função</legend>
              {comGente.length > 0 && lista(comGente)}
              {semGente.length > 0 &&
                (comGente.length > 0 ? (
                  <details>
                    <summary className="flex min-h-11 cursor-pointer items-center font-semibold">Funções sem ninguém hoje ({semGente.length})</summary>
                    <div className="pt-2">{lista(semGente)}</div>
                  </details>
                ) : (
                  lista(semGente)
                ))}
            </fieldset>
          );
        }}
      </Lido>
    </GavetaDeEditar>
  );
}
