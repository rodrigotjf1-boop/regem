'use client';

import { apiGoverno, type CertidaoCurta } from '@/lib/api-governo';
import { TIPOS_NA_ORDEM, nomeComLoja } from '@/lib/governo';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { Selo, texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { Falhou, useLeitura } from '@/components/financeiro/contas/leitura';
import { RecadoDoErro, useEnvio } from './pecas';

// AS CERTIDÕES EM "O que a empresa precisa ter": três valem para a empresa toda, e a do estado e a da cidade são de cada loja. "Não se
// aplica" tira a certidão da lista e dos avisos; "Preciso ter" a traz de volta.

type NaLista = CertidaoCurta & { versao: number; precisa: boolean; guardada: boolean };

export function CertidoesQuePrecisa({ aoMudar, aoAbrir }: { aoMudar: () => void; aoAbrir: (id: string) => void }) {
  const { l, carregar } = useLeitura<NaLista[]>(
    () =>
      apiGoverno.certidoes().then((r) =>
        [
          ...r.itens.map((c) => ({ id: c.id, tipo: c.tipo, nome: c.nome, loja: c.loja, versao: c.versao, precisa: true, guardada: c.temArquivo })),
          ...r.naoPrecisa.map((c) => ({ ...c, precisa: false, guardada: false })),
        ].sort((a, b) => TIPOS_NA_ORDEM.indexOf(a.tipo) - TIPOS_NA_ORDEM.indexOf(b.tipo) || (a.loja ?? '').localeCompare(b.loja ?? '', 'pt-BR')),
      ),
    0,
    'Não consegui ler as certidões agora.',
  );
  const envio = useEnvio(() => {
    carregar();
    aoMudar();
  });
  const marcar = (c: NaLista, precisa: boolean) =>
    void envio.mandar(
      () => apiGoverno.precisa(c.id, { versao: c.versao, precisa }),
      () => {
        toast.success(precisa ? 'Entrou na lista.' : 'Fora da lista: o Regem não avisa mais desta.');
        carregar();
        aoMudar();
      },
    );
  return (
    <section className="space-y-2">
      <h3 className="font-display text-base font-bold">As certidões</h3>
      <p className={`text-sm ${texto2}`}>A federal, a trabalhista e a do FGTS valem para a empresa toda. A do estado e a da cidade são de cada loja.</p>
      {l.tipo === 'lendo' && <SkeletonList rows={3} />}
      {l.tipo === 'erro' && <Falhou msg={l.msg} tentar={carregar} />}
      <RecadoDoErro erro={envio.erro} />
      {l.tipo === 'ok' && (
        <ul className="divide-y divide-border rounded-md border border-border">
          {l.v.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center gap-2 p-3">
              <span className="min-w-0 flex-1 basis-48 break-words text-sm font-bold">{nomeComLoja(c)}</span>
              <span className="flex flex-wrap items-center gap-2">
                <Selo tom={c.guardada ? 'ok' : 'neutro'}>{!c.precisa ? 'Não se aplica' : c.guardada ? 'Guardada' : 'Faltando'}</Selo>
                {c.precisa ? (
                  <>
                    <Button type="button" size="sm" variant="outline" aria-label={`Abrir: ${nomeComLoja(c)}`} onClick={() => aoAbrir(c.id)}>
                      Abrir
                    </Button>
                    <Button type="button" size="sm" variant="outline" disabled={envio.enviando} aria-label={`Não se aplica: ${nomeComLoja(c)}`} onClick={() => marcar(c, false)}>
                      Não se aplica
                    </Button>
                  </>
                ) : (
                  <Button type="button" size="sm" variant="outline" disabled={envio.enviando} aria-label={`Preciso ter: ${nomeComLoja(c)}`} onClick={() => marcar(c, true)}>
                    Preciso ter
                  </Button>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
