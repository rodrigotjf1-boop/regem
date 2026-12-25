'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { BOTAO_DO_PE, Faixa, Secao } from '@/components/financeiro/contas/pecas';
import { Falhou } from '@/components/financeiro/contas/leitura';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { texto2 } from '@/components/ui/lista';
import { Select } from '@/components/ui/select';
import { SkeletonList } from '@/components/ui/skeleton';
import { Gaveta } from '@/components/ui/sobreposto';
import { handleApiError } from '@/lib/api';
import { baixarAnexo } from '@/lib/anexo-do-servidor';
import { apiCozinha } from '@/lib/api-cozinha';
import type { Nomeado, PlanilhaAberta } from '@/lib/cozinha';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { toast } from '@/lib/toast';

// A PLANILHA DO MÊS (SA-5; protótipo `mockups/regem-seguranca-dos-alimentos.html`): o que ficou em branco e o que saiu da faixa, com o que
// foi feito. O que está aqui é o que sai no PDF: em branco continua em branco nos dois.

/** O PDF desce com a sessão. Um por vez: ele demora no mês cheio. */
export function useBaixarPlanilha() {
  const [baixando, setBaixando] = useState(false);
  return {
    baixando,
    async baixar(lojaId: string, mes: string) {
      if (baixando) return;
      setBaixando(true);
      try {
        const { blob, nome } = await apiCozinha.planilhaEmPdf({ lojaId, mes });
        baixarAnexo(blob, nome);
      } catch (e) {
        toast.error(handleApiError(e, 'Não consegui baixar a planilha agora. Tente de novo.'), 9000);
      } finally {
        setBaixando(false);
      }
    },
  };
}

type Leitura = { tipo: 'lendo' } | { tipo: 'erro'; msg: string } | { tipo: 'ok'; v: PlanilhaAberta };

export function GavetaDaPlanilha({ lojaId, titulo, vez, aoFechar }: { lojaId: string; titulo: string; vez: number; aoFechar: () => void }) {
  const campo = useId();
  /** Vazio = o mês de agora, no calendário da loja: quem diz qual é o servidor. */
  const [mes, setMes] = useState('');
  const [meses, setMeses] = useState<Nomeado[]>([]);
  const [l, setL] = useState<Leitura>({ tipo: 'lendo' });
  const [tentativa, setTentativa] = useState(0);
  const ler = useRef(soAMaisNova()).current;
  const pdf = useBaixarPlanilha();
  useEffect(() => {
    setL({ tipo: 'lendo' });
    void ler(
      () => apiCozinha.planilha({ lojaId, ...(mes ? { mes } : {}) }),
      (v) => {
        setMeses(v.meses);
        setL({ tipo: 'ok', v });
      },
      (e) => setL({ tipo: 'erro', msg: handleApiError(e, 'Não consegui abrir a planilha agora.') }),
    );
    return () => ler.invalidar();
  }, [ler, lojaId, mes, vez, tentativa]);
  const d = l.tipo === 'ok' ? l.v : null;
  return (
    <Gaveta
      titulo={d?.titulo ?? titulo}
      aoFechar={aoFechar}
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar}>
            Voltar
          </Button>
          <Button type="button" className={BOTAO_DO_PE} disabled={!d || pdf.baixando} onClick={() => d && void pdf.baixar(lojaId, d.mes)}>
            {pdf.baixando ? 'Baixando…' : 'Baixar a planilha'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {meses.length > 1 && (
          <div className="space-y-1.5">
            <Label htmlFor={campo}>Mês</Label>
            <Select id={campo} value={d?.mes ?? mes} onChange={(e) => setMes(e.target.value)}>
              {meses.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.nome}
                </option>
              ))}
            </Select>
          </div>
        )}
        {l.tipo === 'lendo' && (
          <div aria-busy="true">
            <p className="sr-only" role="status">
              Abrindo a planilha…
            </p>
            <SkeletonList rows={5} />
          </div>
        )}
        {l.tipo === 'erro' && <Falhou msg={l.msg} tentar={() => setTentativa((n) => n + 1)} />}
        {d && (
          <>
            <p className={`text-sm ${texto2}`}>{d.loja}</p>
            <Faixa tom="info" titulo={d.resumo}>
              {d.fica}
            </Faixa>
            <Secao titulo="Em branco">
              <Linhas linhas={d.brancos.map((x) => ({ nome: x.nome, quando: x.quando }))} />
            </Secao>
            <Secao titulo="Fora da faixa">
              <Linhas linhas={d.foras} />
            </Secao>
            {d.registros.esfriaram.length > 0 && (
              <Secao titulo="O que esfriou">
                <Linhas linhas={d.registros.esfriaram} />
              </Secao>
            )}
            {d.registros.oleo.length > 0 && (
              <Secao titulo="O óleo da fritadeira">
                <Linhas linhas={d.registros.oleo} />
              </Secao>
            )}
            {d.registros.amostras.length > 0 && (
              <Secao titulo="As amostras do almoço">
                <Linhas linhas={d.registros.amostras} />
              </Secao>
            )}
          </>
        )}
      </div>
    </Gaveta>
  );
}

const DE_CADA_VEZ = 20;
/** Da mais nova para a mais antiga. O mês em que ninguém mediu tem centenas de linhas em branco: elas aparecem aos poucos. */
function Linhas({ linhas }: { linhas: readonly { nome: string; quando: string; texto?: string; grau?: string }[] }) {
  const [ate, setAte] = useState(DE_CADA_VEZ);
  if (!linhas.length) return <p className="text-sm">Nenhuma.</p>;
  const faltam = linhas.length - ate;
  return (
    <>
      <ul className="divide-y divide-border">
        {linhas.slice(0, ate).map((x, i) => (
          <li key={i} className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1 py-2 text-sm">
            <span className="min-w-0 flex-1 basis-52">
              <b className="block break-words">{x.nome}</b>
              <span className="block">{x.quando}</span>
              {x.texto && <span className={`block break-words ${texto2}`}>{x.texto}</span>}
            </span>
            {x.grau && <b className="whitespace-nowrap font-mono">{x.grau}</b>}
          </li>
        ))}
      </ul>
      {faltam > 0 && (
        <Button type="button" size="sm" variant="outline" onClick={() => setAte((n) => n + 100)}>
          {faltam === 1 ? 'Mostrar mais 1' : `Mostrar mais ${Math.min(faltam, 100)}`}
        </Button>
      )}
    </>
  );
}
