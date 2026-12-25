'use client';

import { useEffect, useId, useState } from 'react';
import { CalendarOff } from 'lucide-react';
import { ErroDaLista } from '@/components/ponto-oficial/ponto-do-dia';
import { useLeitura } from '@/components/relatorios/leitura';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Selo, texto2, type Tom } from '@/components/ui/lista';
import { Skeleton } from '@/components/ui/skeleton';
import { NO_SERVIDOR_DA_LOJA } from '@/components/ui/so-pela-nuvem';
import { podePerm } from '@/lib/api';
import { apiAfastamento, type AfastamentoDaLista } from '@/lib/api-afastamento';
import { dataHoraNaLoja } from '@/lib/hoje-na-loja';
import { dataCheia } from '@/components/vencimentos/partes';
import { GavetaDoAfastamento } from './gaveta-do-afastamento';

// OS AFASTAMENTOS DA LOJA em Pessoas › Gerenciamento de ponto (LD-9; protótipo `mockups/regem-leitor-de-documentos.html`, aba "Exame e
// atestado"): quem está fora, quem ainda vai e quem já voltou nos últimos 60 dias, e "Anotar um afastamento". Presidente e gerente; o
// servidor recorta a loja do gerente. Só na nuvem: o abono desce ao servidor da loja pelo ajuste do ponto de sempre.

const SELO: Record<AfastamentoDaLista['situacao'], { rotulo: string; tom: Tom }> = {
  fora: { rotulo: 'Fora agora', tom: 'aviso' },
  ainda_vai: { rotulo: 'Ainda vai', tom: 'info' },
  ja_voltou: { rotulo: 'Já voltou', tom: 'neutro' },
};

const emDias = (n: number) => (n === 1 ? '1 dia' : `${n} dias`);

export function AfastamentosCard({ aoAnotar }: { aoAnotar: (colaboradorId: string) => void }) {
  const id = useId();
  const [versao, setVersao] = useState(0);
  const [anotando, setAnotando] = useState(false);
  const leitura = useLeitura(() => apiAfastamento.listar(), 'afastamentos', !NO_SERVIDOR_DA_LOJA, versao);
  const pode = !NO_SERVIDOR_DA_LOJA && podePerm('ponto', 'editar');

  // O papel de saúde, no leitor de documentos e no Mister, manda para cá: `/pessoas?afastamento=1` já abre o formulário.
  useEffect(() => {
    if (pode && new URLSearchParams(window.location.search).get('afastamento') === '1') setAnotando(true);
  }, [pode]);

  if (leitura.semAcesso) return null;
  const itens = leitura.dados?.itens ?? [];
  const fora = itens.filter((i) => i.situacao === 'fora').sort((a, b) => a.volta.localeCompare(b.volta));
  const vao = itens.filter((i) => i.situacao === 'ainda_vai').sort((a, b) => a.primeiroDia.localeCompare(b.primeiroDia));
  const voltaram = itens.filter((i) => i.situacao === 'ja_voltou');
  const recarregar = () => setVersao((v) => v + 1);

  return (
    <Card className="min-w-0 space-y-3 p-4" role="region" aria-labelledby={id}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 basis-64">
          <h2 id={id} className="flex items-center gap-2 font-display text-sm font-bold">
            <CalendarOff className="h-4 w-4 flex-none" aria-hidden="true" /> Afastamentos
          </h2>
          <p className={`text-sm ${texto2}`}>
            {NO_SERVIDOR_DA_LOJA
              ? 'Os afastamentos se anotam no Regem na nuvem: abra esta mesma tela lá. Aqui, no servidor da loja, eles não aparecem.'
              : 'Quem ficou fora, o primeiro dia e quantos dias. O papel e o motivo não entram.'}
          </p>
        </div>
        {pode && (
          <Button type="button" variant="outline" className="h-auto min-h-11 whitespace-normal" onClick={() => setAnotando(true)}>
            Anotar um afastamento
          </Button>
        )}
      </div>

      {!NO_SERVIDOR_DA_LOJA && !leitura.dados && !leitura.erro && (
        <div aria-busy="true">
          <p className="sr-only" role="status">
            Carregando os afastamentos…
          </p>
          <Skeleton className="h-10" />
        </div>
      )}
      {leitura.erro && <ErroDaLista texto={`Não consegui ler os afastamentos. ${leitura.erro}`} aoTentar={recarregar} />}
      {leitura.falhaAoAtualizar && <ErroDaLista texto={`Não consegui atualizar os afastamentos (${leitura.falhaAoAtualizar}). A lista mostra a última leitura.`} aoTentar={recarregar} />}

      {leitura.dados &&
        (fora.length || vao.length ? (
          <Lista itens={[...fora, ...vao]} />
        ) : (
          <p className="text-sm">{voltaram.length ? 'Ninguém fora agora.' : 'Nenhum afastamento anotado nos últimos 60 dias.'}</p>
        ))}
      {voltaram.length > 0 && (
        <details>
          <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold">Já voltaram nos últimos 60 dias ({voltaram.length})</summary>
          <Lista itens={voltaram} />
        </details>
      )}
      {leitura.dados && leitura.dados.quantos > itens.length && (
        <p className={`text-sm ${texto2}`}>
          Mostrando os {itens.length} mais novos de {leitura.dados.quantos}.
        </p>
      )}

      {anotando && (
        <GavetaDoAfastamento
          aoFechar={() => setAnotando(false)}
          aoAnotar={(colaboradorId) => {
            setAnotando(false);
            recarregar();
            aoAnotar(colaboradorId);
          }}
        />
      )}
    </Card>
  );
}

function Lista({ itens }: { itens: AfastamentoDaLista[] }) {
  return (
    <ul className="divide-y divide-border">
      {itens.map((i) => (
        <li key={i.id} className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1 py-2.5">
          <div className="min-w-0 flex-1 basis-56">
            <p className="break-words text-sm font-semibold">{i.nome}</p>
            <p className="text-sm">
              {i.dias === 1 ? `1 dia, em ${dataCheia(i.primeiroDia)}.` : `${emDias(i.dias)}, de ${dataCheia(i.primeiroDia)} a ${dataCheia(i.ultimoDia)}.`} Volta {dataCheia(i.volta)}.
            </p>
            <p className={`break-words text-xs ${texto2}`}>
              {[
                i.loja,
                i.diasAbonados ? `o ponto abonou ${emDias(i.diasAbonados)}` : 'o ponto não mudou',
                `anotado${i.anotadoPor ? ` por ${i.anotadoPor}` : ''} em ${dataHoraNaLoja(i.anotadoEm)}`,
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
          </div>
          <Selo tom={SELO[i.situacao].tom}>{SELO[i.situacao].rotulo}</Selo>
        </li>
      ))}
    </ul>
  );
}
