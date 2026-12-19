'use client';

import { useState } from 'react';
import type { AjustesDoEsocialResposta } from '@/lib/api-esocial';
import { cnpjComMascara } from '@/lib/br';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { Selo, texto2 } from '@/components/ui/lista';
import { Gaveta } from '@/components/ui/sobreposto';
import { dataLonga } from '@/components/admissao/textos';

// "A PROCURAÇÃO NO e-CAC PARA A DMS" (protótipo, aba "eSocial", a gaveta do "Ver o passo a passo"), com os passos e as marcas
// "a confirmar" do protótipo aprovado: os nomes das telas e dos perfis no e-CAC ainda não foram conferidos no portal. "Já dei a
// procuração" só avisa a DMS (o servidor grava quem e quando); quem confere é a DMS, no Console dela — o envio só liga depois.

function AConfirmar({ children }: { children: React.ReactNode }) {
  return (
    <span className="ml-1 inline-block align-middle">
      <Selo tom="aviso">{children}</Selo>
    </span>
  );
}

export function ProcuracaoPassoAPasso({
  dados,
  aoFechar,
  aoInformar,
}: {
  dados: AjustesDoEsocialResposta;
  aoFechar: () => void;
  /** `true` = o aviso foi gravado (a gaveta fecha). */
  aoInformar: () => Promise<boolean>;
}) {
  const [gravando, setGravando] = useState(false);
  const p = dados.procuracao;
  const cnpj = dados.cnpjDaDms ? cnpjComMascara(dados.cnpjDaDms) : null;

  async function copiar() {
    if (!cnpj) return;
    try {
      await navigator.clipboard.writeText(cnpj);
      toast.success(`CNPJ da DMS copiado: ${cnpj}`);
    } catch {
      toast.info(`Não deu para copiar sozinho. O CNPJ da DMS é ${cnpj}.`);
    }
  }

  async function informar() {
    setGravando(true);
    const ok = await aoInformar();
    setGravando(false);
    if (ok) aoFechar();
  }

  return (
    <Gaveta
      titulo="A procuração no e-CAC para a DMS"
      aoFechar={aoFechar}
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar}>
            Fechar
          </Button>
          {dados.podeMudar && p.estado === 'falta' && (
            <Button type="button" disabled={gravando} onClick={() => void informar()}>
              {gravando ? 'Avisando…' : 'Já dei a procuração'}
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-4 text-sm">
        <p className="m-0">Para o presidente. Feita uma vez, vale para todos os registros que o Regem enviar. A loja não entrega certificado nem senha a ninguém.</p>
        <ol className="m-0 list-decimal space-y-2 pl-5">
          <li>
            <b>Entre no e-CAC como a empresa.</b> Com o certificado digital dela ou como o representante dela.
            <AConfirmar>o jeito de entrar: a confirmar no e-CAC</AConfirmar>
          </li>
          <li>
            <b>Abra as procurações</b> e escolha fazer uma nova.
          </li>
          <li>
            <b>Informe o CNPJ da DMS</b> como procuradora. O Regem mostra o número aqui, para copiar.
            {cnpj ? (
              <span className="mt-1 flex flex-wrap items-center gap-2">
                <span className="font-mono font-semibold">{cnpj}</span>
                <Button type="button" variant="outline" size="sm" onClick={() => void copiar()}>
                  Copiar o CNPJ da DMS
                </Button>
              </span>
            ) : (
              <span className={`mt-1 block ${texto2}`}>O CNPJ da DMS aparece aqui quando a DMS terminar a configuração do envio. Volte mais tarde.</span>
            )}
          </li>
          <li>
            <b>Marque só os perfis do eSocial destes dois envios:</b> o do registro preliminar (S-2190) e o de rotinas (S-2200). Nada da folha do mês.
            <AConfirmar>os nomes no e-CAC: a confirmar</AConfirmar>
          </li>
          <li>
            <b>Escolha a validade e confirme.</b>
            <AConfirmar>a validade: a confirmar no e-CAC</AConfirmar>
          </li>
          <li>
            <b>Volte aqui e toque em &quot;Já dei a procuração&quot;.</b> A DMS confere antes de o envio poder ser ligado.
          </li>
        </ol>
        <section className="space-y-1" aria-labelledby="esocial-sem-procuracao">
          <h3 id="esocial-sem-procuracao" className="m-0 font-display text-base font-bold">
            Sem a procuração
          </h3>
          <p className="m-0">
            O eSocial recusa o envio (a ocorrência 411) e nada fica registrado. A procuração só cobre estes perfis: a folha do mês, os pagamentos e as guias continuam com a
            contabilidade.
          </p>
        </section>
        {p.estado === 'informada' && (
          <p className="m-0 font-semibold" role="status">
            {p.informadaPorNome ?? 'O presidente'} avisou que deu a procuração ({dataLonga(p.informadaEm)}). A DMS confere e mostra o resultado em Ajustes.
          </p>
        )}
        {p.estado === 'conferida' && (
          <p className="m-0 font-semibold" role="status">
            Conferida pela DMS em {dataLonga(p.conferidaEm)}.
          </p>
        )}
        {!dados.podeMudar && p.estado === 'falta' && <p className={`m-0 ${texto2}`}>Só o presidente avisa que deu a procuração.</p>}
      </div>
    </Gaveta>
  );
}
