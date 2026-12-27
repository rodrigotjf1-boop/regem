'use client';

import { useState } from 'react';
import { apiPrazos } from '@/lib/api-prazos-pessoas';
import type { GavetaDoPrazo, LicencasNaTela, PessoaDaLicenca } from '@/lib/prazos-pessoas';
import { toast } from '@/lib/toast';
import { Falhou, useLeitura } from '@/components/financeiro/contas/leitura';
import { BOTAO_DO_PE } from '@/components/financeiro/contas/pecas';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { SkeletonList } from '@/components/ui/skeleton';
import { Gaveta } from '@/components/ui/sobreposto';
import { Faixa, Fontes } from './pecas';
import { CampoDoDia, diaCabe } from './quadro-do-envio';
import { doErro, useEnvio } from './use-envio';

// A LICENÇA DO PAI começa por uma data: a prevista, ou a do nascimento. Um campo só, e o próprio dia diz qual das duas é. Com ela, o prazo
// entra na lista e a gaveta dele abre em seguida. Só a data: nada sobre a criança nem sobre a família.

export function LicencaDoPai({ voltarPara, aoFechar, aoGravar }: { voltarPara: string; aoFechar: () => void; aoGravar: (linha: string, gaveta: GavetaDoPrazo | null) => void }) {
  const leitura = useLeitura<LicencasNaTela>(apiPrazos.licencas, 0, 'Não consegui ler a equipe agora.');
  const [quem, setQuem] = useState('');
  const [dia, setDia] = useState('');
  const envio = useEnvio();
  const t = leitura.l.tipo === 'ok' ? leitura.l.v : null;
  const p = t?.pessoas.find((x) => x.id === quem) ?? null;

  const escolher = (id: string) => {
    setQuem(id);
    setDia(t?.pessoas.find((x) => x.id === id)?.dia ?? '');
    envio.setErro('');
  };
  const gravar = (novo: string | null) => {
    if (!t || !p) return;
    void envio.mandar(
      { pessoa: p.id, dia: novo, versao: p.versao },
      (pedido) => apiPrazos.anotarLicenca(p.id, { dia: novo, versao: p.versao, pedido }),
      (r) => {
        toast.success(novo ? `Data anotada. O prazo de ${p.nome} entrou na lista.` : `Data tirada. O prazo de ${p.nome} saiu da lista.`);
        aoGravar(r.linha, r.gaveta);
      },
      (e) => {
        const agora = doErro<{ pessoa: PessoaDaLicenca }>(e).pessoa;
        if (e.code !== 'LICENCA_MUDOU' || !agora) return false;
        leitura.trocar({ ...t, pessoas: t.pessoas.map((x) => (x.id === agora.id ? agora : x)) });
        setDia(agora.dia ?? '');
        return false;
      },
    );
  };
  const pronto = !!t && !!p && diaCabe(t.campo, dia) && dia !== (p.dia ?? '');

  return (
    <Gaveta
      titulo="Anotar a licença do pai"
      aoFechar={aoFechar}
      voltarPara={voltarPara}
      rodape={
        <>
          <Button type="button" variant="outline" disabled={envio.enviando} onClick={aoFechar}>
            Voltar
          </Button>
          {p?.dia && (
            <Button type="button" variant="outline" className={BOTAO_DO_PE} disabled={envio.enviando} onClick={() => gravar(null)}>
              Tirar a data
            </Button>
          )}
          <Button type="button" className={BOTAO_DO_PE} disabled={!pronto || envio.enviando} onClick={() => gravar(dia)}>
            {envio.enviando ? 'Gravando…' : 'Gravar a data'}
          </Button>
        </>
      }
    >
      {leitura.l.tipo === 'lendo' && (
        <div aria-busy="true">
          <p className="sr-only" role="status">
            Carregando a equipe…
          </p>
          <SkeletonList rows={2} />
        </div>
      )}
      {leitura.l.tipo === 'erro' && <Falhou msg={leitura.l.msg} tentar={leitura.carregar} />}
      {t && (
        <div className="space-y-4 text-sm">
          {t.textos.map((x) => (
            <p key={x} className="break-words">
              {x}
            </p>
          ))}
          {t.pessoas.length === 0 ? (
            <Faixa tom="info">Ninguém da equipe para anotar aqui.</Faixa>
          ) : (
            <>
              <div className="space-y-1">
                <Label htmlFor="pai-quem">Quem vai ser pai</Label>
                <Select id="pai-quem" value={quem} disabled={envio.enviando} onChange={(e) => escolher(e.target.value)}>
                  <option value="">Escolha a pessoa</option>
                  {t.pessoas.map((x) => (
                    <option key={x.id} value={x.id}>
                      {[x.nome, x.meta].filter(Boolean).join(', ')}
                    </option>
                  ))}
                </Select>
              </div>
              {p?.texto && (
                <Faixa tom="info" titulo="Já está anotado">
                  {p.texto}
                </Faixa>
              )}
              {p && <CampoDoDia id="pai-dia" campo={t.campo} valor={dia} aoMudar={setDia} />}
            </>
          )}
          {envio.erro && (
            <p role="alert" className="break-words rounded-md bg-destructive/10 px-3 py-2">
              {envio.erro}
            </p>
          )}
          <Fontes fontes={t.fontes} />
        </div>
      )}
    </Gaveta>
  );
}
