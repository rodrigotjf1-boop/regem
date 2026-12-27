'use client';

import { useId, useState } from 'react';
import { apiSaude } from '@/lib/api-saude-trabalho';
import { diaBr, plural } from '@/lib/prazos-pessoas';
import { LIMITES, type DatasNaTela } from '@/lib/saude-trabalho';
import { toast } from '@/lib/toast';
import { useLeitura } from '@/components/financeiro/contas/leitura';
import { Faixa } from '@/components/prazos-pessoas/pecas';
import { diaCabe } from '@/components/prazos-pessoas/quadro-do-envio';
import { doErro, useEnvio } from '@/components/prazos-pessoas/use-envio';
import { Input } from '@/components/ui/input';
import { FiltroBusca, semAcento, texto2 } from '@/components/ui/lista';
import { GavetaDeEditar, Lido } from './gaveta-de-editar';
import { Dica } from './pecas';

// PREENCHER AS DATAS (SST-1, "a primeira vez"): uma linha por pessoa que ainda não tem data nenhuma, com o dia do último exame. Salva só as
// preenchidas, de uma vez, e diz quantas faltam. Só o dia: qual exame foi e o que o papel diz não se perguntam aqui.

type Pessoa = DatasNaTela['pessoas'][number];
const cabe = (p: Pessoa, dia: string): boolean => diaCabe({ min: p.de, max: p.ate }, dia);
/** Enquanto a pessoa digita o ano, o campo já tem um dia ("0002-02-20"): isso é um dia pela metade, e não um dia errado. */
const inteiro = (dia: string): boolean => dia >= '1900';

function DiaDe({ p, dia, id, comLoja, aoMudar }: { p: Pessoa; dia: string; id: string; comLoja: boolean; aoMudar: (dia: string) => void }) {
  const fora = inteiro(dia) && !cabe(p, dia);
  return (
    <li className="min-w-0 space-y-1">
      <label htmlFor={id} className="block break-words">
        <b>{p.nome}</b>, {p.funcao.charAt(0).toLowerCase() + p.funcao.slice(1)}
        {comLoja && <span className={texto2}> · {p.loja}</span>}
      </label>
      <Input
        id={id}
        type="date"
        min={p.de}
        max={p.ate}
        value={dia}
        onChange={(e) => aoMudar(e.target.value)}
        aria-invalid={fora || undefined}
        aria-describedby={fora ? `${id}-dica` : undefined}
        className="min-w-0 max-w-56"
      />
      {fora && (
        <p id={`${id}-dica`} className="text-xs font-semibold text-destructive">
          De {diaBr(p.de)} a {diaBr(p.ate)}.
        </p>
      )}
    </li>
  );
}

export function PreencherAsDatas({ voltarPara, aoFechar, aoMudar }: { voltarPara: string; aoFechar: () => void; aoMudar: () => void }) {
  const id = useId();
  const envio = useEnvio();
  const leitura = useLeitura<DatasNaTela>(apiSaude.datas, 0, 'Não consegui ler as pessoas agora. Nada mudou.');
  const [dias, setDias] = useState<Record<string, string>>({});
  const [busca, setBusca] = useState('');
  const d = leitura.l.tipo === 'ok' ? leitura.l.v : null;
  const ditas = (d?.pessoas ?? []).filter((p) => !!dias[p.id]);
  const conferir = ditas.filter((p) => !cabe(p, dias[p.id])).length;

  const salvar = () => {
    if (!ditas.length || conferir) return;
    const pessoas = ditas.slice(0, LIMITES.datasPorVez).map((p) => ({ id: p.id, dia: dias[p.id] }));
    void envio.mandar(
      { pessoas },
      (pedido) => apiSaude.gravarDatas({ pessoas, pedido }),
      (r) => {
        toast.success(r.feito);
        aoMudar();
        // Mais do que cabe de uma vez: as outras continuam aqui, já preenchidas.
        if (ditas.length > pessoas.length) leitura.trocar(r);
        else aoFechar();
      },
      (e) => {
        const { datas } = doErro<{ datas: DatasNaTela }>(e);
        // A lista de agora entra no lugar, e o que a pessoa já escreveu fica: quem saiu da lista leva o dia junto.
        if (e.code === 'DATAS_MUDARAM' && datas) {
          leitura.trocar(datas);
          aoMudar();
        }
        return false;
      },
    );
  };

  return (
    <GavetaDeEditar
      titulo="Preencher as datas"
      media
      voltarPara={voltarPara}
      envio={envio}
      porSalvar={ditas.length ? plural(ditas.length, 'data preenchida', 'datas preenchidas') : ''}
      pronto={ditas.length > 0 && conferir === 0}
      aoFechar={aoFechar}
      aoSalvar={salvar}
    >
      <Dica>Uma linha por pessoa, com o dia do último exame. Está no atestado que ficou com você ou com o contador. Pode salvar pela metade.</Dica>
      <Lido leitura={leitura}>
        {({ pessoas, prontas, comOPresidente }) => {
          const texto = semAcento(busca);
          const linhas = pessoas.filter((p) => !texto || semAcento(`${p.nome} ${p.funcao} ${p.loja}`).includes(texto));
          const comLoja = new Set(pessoas.map((p) => p.loja)).size > 1;
          const doPresidente = comOPresidente > 0 && `${plural(comOPresidente, 'pessoa sem a data é', 'pessoas sem a data são')} com o presidente.`;
          if (!pessoas.length)
            return (
              <Faixa tom={comOPresidente ? 'info' : 'ok'} titulo={comOPresidente ? 'Nenhuma data para você preencher' : 'Todo mundo já tem a data do último exame'}>
                {doPresidente}
              </Faixa>
            );
          return (
            <>
              {pessoas.length > 8 && <FiltroBusca id={`${id}-busca`} valor={busca} aoMudar={setBusca} placeholder="Nome ou função" />}
              {linhas.length === 0 ? (
                <Dica>Ninguém com esse nome ou função.</Dica>
              ) : (
                <fieldset disabled={envio.enviando} className="min-w-0">
                  <legend className="sr-only">O dia do último exame de cada pessoa</legend>
                  <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    {linhas.map((p) => (
                      <DiaDe key={p.id} p={p} dia={dias[p.id] ?? ''} id={`${id}-${p.id}`} comLoja={comLoja} aoMudar={(dia) => setDias((a) => ({ ...a, [p.id]: dia }))} />
                    ))}
                  </ul>
                </fieldset>
              )}
              <p role="status" className="break-words font-semibold">
                {ditas.length ? `${ditas.length} de ${pessoas.length} com o dia preenchido.` : `${plural(pessoas.length, 'pessoa', 'pessoas')} sem a data.`}
                {conferir > 0 && ` Confira o dia de ${plural(conferir, 'pessoa', 'pessoas')}.`}
              </p>
              {(prontas > 0 || doPresidente) && (
                <Dica>
                  {prontas > 0 && `${plural(prontas, 'pessoa já tem', 'pessoas já têm')} a data.`} {doPresidente}
                </Dica>
              )}
            </>
          );
        }}
      </Lido>
    </GavetaDeEditar>
  );
}
