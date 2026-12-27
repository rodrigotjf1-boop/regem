'use client';

import { useId, useState } from 'react';
import { apiSaude } from '@/lib/api-saude-trabalho';
import { LIMITES, MAQUINAS, NOME_DA_PECA, ORIGENS, type FuncoesNaTela, type Grupo, type GrupoParaMudar, type Maquina, type OrigemDoPrazo } from '@/lib/saude-trabalho';
import { toast } from '@/lib/toast';
import { useLevarOFoco } from '@/lib/use-levar-o-foco';
import { useLeitura } from '@/components/financeiro/contas/leitura';
import { Marca } from '@/components/financeiro/contas/pecas';
import { doErro, useEnvio } from '@/components/prazos-pessoas/use-envio';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { semAcento, texto2 } from '@/components/ui/lista';
import { Escolhas } from '@/components/vencimentos/governo/pecas';
import { GavetaDeEditar, Lido } from './gaveta-de-editar';
import { Dica } from './pecas';

// O QUE UM GRUPO PEDE (SST-3 e SST-5), só do presidente: de quantos em quantos meses é o exame e de onde veio esse prazo, a máquina que pede
// treino e o equipamento. É o que está no programa de riscos da loja; sem ele, o prazo não passa do caminho mais seguro. A data de cada
// pessoa não muda: muda até quando ela vale.

interface Campos { meses: string; origem: OrigemDoPrazo; maquinas: Maquina[]; equipamento: string[] }
const naTela = (g: GrupoParaMudar): Campos => ({ meses: String(g.meses), origem: g.origem, maquinas: g.maquinas, equipamento: g.equipamento });
const iguais = (a: Campos, b: Campos): boolean => JSON.stringify(a) === JSON.stringify(b);

function doPrazo(meses: number, origem: OrigemDoPrazo, g: GrupoParaMudar): string {
  if (meses < LIMITES.prazoMenor || meses > LIMITES.prazoMaior) return `De ${LIMITES.prazoMenor} a ${LIMITES.prazoMaior} meses. A norma não deixa passar de 2 anos.`;
  if (origem === 'seguro' && meses > g.mesesSemPrograma) return `Sem o programa de riscos, no máximo ${g.mesesSemPrograma}. Mais tempo que isso, só se o programa disser.`;
  return '';
}

/** As peças do grupo: tirar uma, e escrever outra e acrescentar. */
function Equipamento({ id, pecas, nova, aoMudar, aoEscrever }: { id: string; pecas: string[]; nova: string; aoMudar: (l: string[]) => void; aoEscrever: (t: string) => void }) {
  const [erro, setErro] = useState('');
  // Tirar uma peça tira o botão da tela: o cursor vai para o campo, e não se perde.
  const irPara = useLevarOFoco();
  const acrescentar = () => {
    const nome = nova.trim().replace(/\s+/g, ' ');
    if (!nome) return;
    if (!NOME_DA_PECA.test(nome)) return setErro('Só o nome da peça, de 2 a 40 letras.');
    if (pecas.some((x) => semAcento(x) === semAcento(nome))) return setErro(`${nome} já está na lista.`);
    if (pecas.length >= LIMITES.pecasDoGrupo) return setErro(`Cabem até ${LIMITES.pecasDoGrupo} peças.`);
    aoMudar([...pecas, nome]);
    aoEscrever('');
    setErro('');
  };
  return (
    <fieldset className="min-w-0 space-y-2">
      <legend className="mb-1 font-semibold">O equipamento</legend>
      {pecas.length === 0 ? (
        <Dica>Nenhum equipamento neste grupo.</Dica>
      ) : (
        <ul className="divide-y divide-border rounded-md border border-border px-3">
          {pecas.map((nome) => (
            <li key={nome} className="flex items-center justify-between gap-3 py-1">
              <span className="min-w-0 break-words">{nome}</span>
              <button
                type="button"
                aria-label={`Tirar: ${nome}`}
                className={`min-h-10 flex-none rounded-md px-2 font-semibold underline underline-offset-2 hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${texto2}`}
                onClick={() => {
                  aoMudar(pecas.filter((x) => x !== nome));
                  irPara(`${id}-nova`);
                }}
              >
                Tirar
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="space-y-1">
        <Label htmlFor={`${id}-nova`}>Outra peça</Label>
        <div className="flex flex-wrap gap-2">
          <Input
            id={`${id}-nova`}
            value={nova}
            maxLength={40}
            autoComplete="off"
            className="min-w-0 flex-1 basis-44"
            aria-invalid={!!erro || undefined}
            aria-describedby={`${id}-nova-dica`}
            onChange={(e) => {
              aoEscrever(e.target.value);
              setErro('');
            }}
            onKeyDown={(e) => {
              if (e.key !== 'Enter') return;
              e.preventDefault();
              acrescentar();
            }}
          />
          <Button type="button" variant="outline" disabled={!nova.trim()} onClick={acrescentar}>
            Acrescentar
          </Button>
        </div>
        <p id={`${id}-nova-dica`} role={erro ? 'alert' : undefined} className={erro ? 'break-words text-xs font-semibold text-destructive' : `break-words text-xs ${texto2}`}>
          {erro || (nova.trim() ? 'Toque em Acrescentar, ou apague o que escreveu.' : 'O que só alguns usam, como a luva de aço, você entrega na gaveta da pessoa.')}
        </p>
      </div>
    </fieldset>
  );
}

export function MudarOGrupo({ grupo, nome, voltarPara, aoFechar, aoMudar }: { grupo: Grupo; nome: string; voltarPara: string; aoFechar: () => void; aoMudar: () => void }) {
  const id = useId();
  const envio = useEnvio();
  const leitura = useLeitura<FuncoesNaTela>(apiSaude.funcoes, 0, 'Não consegui ler o que este grupo pede agora. Nada mudou.');
  /** Nulo: ninguém mexeu, e vale o que está guardado. */
  const [mexido, setMexido] = useState<Campos | null>(null);
  const [nova, setNova] = useState('');
  const g = leitura.l.tipo === 'ok' ? leitura.l.v.grupos.find((x) => x.grupo === grupo) : undefined;
  const c = g && (mexido ?? naTela(g));
  const meses = c && /^\d{1,2}$/.test(c.meses) ? Number(c.meses) : 0;
  const erroDoPrazo = g && c ? doPrazo(meses, c.origem, g) : '';
  const mudou = !!g && !!c && !iguais(c, naTela(g));

  const salvar = () => {
    if (!g || !c || !mudou || erroDoPrazo || nova.trim()) return;
    const corpo = { meses, origem: c.origem, maquinas: c.maquinas, equipamento: c.equipamento, versao: g.versao };
    void envio.mandar(
      corpo,
      () => apiSaude.mudarGrupo(grupo, corpo),
      () => {
        toast.success(`Salvo: o que ${nome} pede.`);
        aoMudar();
        aoFechar();
      },
      (e) => {
        const { grupo: agora } = doErro<{ grupo: GrupoParaMudar }>(e);
        // Outra pessoa mudou este grupo: a tela mostra o de agora, e quem ia salvar confere antes de mudar de novo.
        if (e.code === 'GRUPO_MUDOU' && agora && leitura.l.tipo === 'ok') {
          leitura.trocar({ ...leitura.l.v, grupos: leitura.l.v.grupos.map((x) => (x.grupo === agora.grupo ? agora : x)) });
          setMexido(null);
          aoMudar();
        }
        return false;
      },
    );
  };

  return (
    <GavetaDeEditar
      titulo={nome}
      voltarPara={voltarPara}
      envio={envio}
      porSalvar={mudou || nova.trim() ? `o que você mudou em ${nome}` : ''}
      pronto={mudou && !erroDoPrazo && !nova.trim()}
      aoFechar={aoFechar}
      aoSalvar={salvar}
    >
      <Dica>O que está no programa de riscos da loja vale mais que isto: copie de lá. A data de cada pessoa não muda, só até quando ela vale.</Dica>
      <Lido leitura={leitura}>
        {() =>
          c && (
            <fieldset disabled={envio.enviando} className="min-w-0 space-y-4">
              <legend className="sr-only">O que {nome} pede</legend>
              <div className="space-y-1">
                <Label htmlFor={`${id}-meses`}>De quantos em quantos meses é o exame</Label>
                <Input
                  id={`${id}-meses`}
                  inputMode="numeric"
                  maxLength={2}
                  autoComplete="off"
                  className="max-w-24"
                  value={c.meses}
                  onChange={(e) => setMexido({ ...c, meses: e.target.value.replace(/\D/g, '') })}
                  aria-invalid={!!erroDoPrazo || undefined}
                  aria-describedby={`${id}-meses-dica`}
                />
                <p id={`${id}-meses-dica`} role={erroDoPrazo ? 'alert' : undefined} className={erroDoPrazo ? 'break-words text-xs font-semibold text-destructive' : `break-words text-xs ${texto2}`}>
                  {erroDoPrazo || '12 é todo ano; 24, a cada 2 anos.'}
                </p>
              </div>
              <Escolhas legenda="De onde vem este prazo" opcoes={ORIGENS} valor={c.origem} aoMudar={(origem) => setMexido({ ...c, origem })} />
              <fieldset className="min-w-0 space-y-2">
                <legend className="mb-1 font-semibold">Treino antes de usar</legend>
                {MAQUINAS.map((m) => (
                  <Marca
                    key={m.maquina}
                    id={`${id}-${m.maquina}`}
                    marcada={c.maquinas.includes(m.maquina)}
                    aoMudar={(sim) => setMexido({ ...c, maquinas: MAQUINAS.map((x) => x.maquina).filter((x) => (x === m.maquina ? sim : c.maquinas.includes(x))) })}
                  >
                    {m.nome}
                  </Marca>
                ))}
                <Dica>Marque a que o grupo todo usa. De quem usa só às vezes, registre o treino na gaveta da pessoa. O do extintor é de todos.</Dica>
              </fieldset>
              <Equipamento id={id} pecas={c.equipamento} nova={nova} aoMudar={(equipamento) => setMexido({ ...c, equipamento })} aoEscrever={setNova} />
            </fieldset>
          )
        }
      </Lido>
    </GavetaDeEditar>
  );
}
