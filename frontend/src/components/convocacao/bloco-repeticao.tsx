'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { apiConvocacao, type LinhaDaRepeticao } from '@/lib/api-convocacao';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { NomeComApoio, Selo, texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { DialogoMotivo } from './dialogo-motivo';

// "PEDE REVISÃO: A MESMA PESSOA NOS MESMOS DIAS" (frente 3 da contratação, fase 7; protótipo
// `mockups/regem-contratacao-intermitente.html`, aba "Convocação", linhas 4110–4121): quem tem 3 semanas seguidas ou mais no
// mesmo dia da semana e na mesma faixa — a conta é do servidor. Cada convocação da sequência sem o motivo ganha "Registrar o
// motivo". O "Oferecer a vaga CLT" do protótipo fica fora desta fase: a vaga CLT de quem já é intermitente entra por termo
// aditivo, que ainda não existe no servidor (a gaveta de hoje nasce do turno em aberto da Escala).

function diaCurto(iso: string): string {
  return `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
}

export function BlocoRepeticao({ versao }: { versao: number }) {
  const [linhas, setLinhas] = useState<LinhaDaRepeticao[] | null>(null);
  const [erro, setErro] = useState(false);
  const [motivo, setMotivo] = useState<{ convocacaoId: string; titulo: string } | null>(null);
  const ler = useRef(soAMaisNova()).current;

  const carregar = useCallback(() => {
    setErro(false);
    ler(
      () => apiConvocacao.repeticoes(),
      (r) => setLinhas(r.linhas),
      () => setErro(true),
    );
  }, [ler]);

  useEffect(() => {
    carregar();
  }, [carregar, versao]);

  return (
    <Card className="space-y-3 p-4 text-sm">
      <div className="space-y-1">
        <h3 id="repeticao-titulo" className="m-0 font-display text-base font-bold">
          Pede revisão: a mesma pessoa nos mesmos dias
        </h3>
        <p className={`m-0 ${texto2}`}>A alternância tem de ser real. O Regem avisa a partir da 3ª semana seguida (proposta).</p>
      </div>
      {linhas === null && !erro && <SkeletonList rows={2} />}
      {erro && (
        <div className="flex flex-wrap items-center gap-3" role="alert">
          <span className="min-w-0 flex-1 basis-60">Não deu para ler quem pede revisão.</span>
          <Button type="button" variant="outline" size="sm" onClick={carregar}>
            Tentar de novo
          </Button>
        </div>
      )}
      {linhas && !erro && linhas.length === 0 && (
        <p className={`m-0 ${texto2}`}>
          <b className="block text-foreground">Ninguém nos mesmos dias</b>
          Quando a mesma pessoa pegar o mesmo dia da semana 3 semanas seguidas, ela aparece aqui.
        </p>
      )}
      {linhas && linhas.length > 0 && (
        <ul className="m-0 list-none space-y-2 p-0" aria-labelledby="repeticao-titulo">
          {linhas.map((l) => (
            <li key={`${l.colaboradorId}-${l.datas[0]}`} className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-card p-3">
              <div className="min-w-0 flex-1 basis-64">
                <NomeComApoio nome={l.titulo} apoio={l.detalhe}>
                  {l.semMotivo.length > 0 && <Selo tom="aviso">Sem o motivo</Selo>}
                </NomeComApoio>
              </div>
              {l.semMotivo.length > 0 && (
                <div className="flex flex-wrap items-center gap-2">
                  {l.semMotivo.map((s) => (
                    <Button
                      key={s.convocacaoId}
                      type="button"
                      variant="outline"
                      size="sm"
                      aria-label={`Registrar o motivo de ${l.nome} em ${diaCurto(s.data)}`}
                      onClick={() => setMotivo({ convocacaoId: s.convocacaoId, titulo: `${l.nome} · ${diaCurto(s.data)}` })}
                    >
                      Registrar o motivo{l.semMotivo.length > 1 ? ` · ${diaCurto(s.data)}` : ''}
                    </Button>
                  ))}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      <p className={`m-0 text-xs ${texto2}`}>
        A vaga CLT para quem já é intermitente entra por termo aditivo no mesmo contrato, sem contrato de experiência — esse caminho ainda não está
        no Regem.
      </p>
      {motivo && (
        <DialogoMotivo
          convocacaoId={motivo.convocacaoId}
          titulo={motivo.titulo}
          aoFechar={() => setMotivo(null)}
          aoGravado={() => {
            setMotivo(null);
            carregar();
          }}
        />
      )}
    </Card>
  );
}
