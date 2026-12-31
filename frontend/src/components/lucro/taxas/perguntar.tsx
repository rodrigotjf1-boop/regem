'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { handleApiError } from '@/lib/api';
import { apiTaxasDoVale } from '@/lib/api-lucro';
import { diaBr } from '@/lib/conciliacao';
import type { PortaDoEnvio, PreviaDoEnvio } from '@/lib/envio-ao-fornecedor';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { comoEnvio, daOperadora, type PreviaDaPergunta, type ValeNaTela } from '@/lib/taxas-do-vale';
import { toast } from '@/lib/toast';
import { Mandar } from '@/components/compras/envio/mandar';
import { CopiarTexto, TextoPronto } from '@/components/conciliacao/quadro';
import { Falhou } from '@/components/financeiro/contas/leitura';
import { BOTAO_DO_PE, Faixa, Par, Pares } from '@/components/financeiro/contas/pecas';
import { Button } from '@/components/ui/button';
import { SkeletonList } from '@/components/ui/skeleton';
import { Dialogo } from '@/components/ui/sobreposto';

// "RECLAMAR COM A VALE SOL" (protótipo `mockups/regem-lucro-do-prato-e-taxas.html`, LP-9): os números do relatório, o limite que alguém da DMS leu
// hoje e uma pergunta. Três caminhos, e quem escolhe é o servidor: esperar a leitura da norma, copiar o texto (sem a operadora no cadastro, ou
// com o envio desligado) ou mandar daqui, com "enviar", o número e o mesmo diálogo das compras.

const FALHA = 'Não consegui preparar a mensagem agora.';

export function Perguntar({ vale, mes, hoje, voltarPara, aoFechar, aoMudar }: {
  vale: ValeNaTela;
  mes: string;
  hoje: string;
  voltarPara?: string;
  aoFechar: () => void;
  /** Algo mudou no servidor: quem abriu relê. */
  aoMudar: () => void;
}) {
  const alvo = useRef(daOperadora(vale, mes)).current;
  const [previa, setPrevia] = useState<PreviaDaPergunta | null>(null);
  const [erro, setErro] = useState('');
  const ler = useRef(soAMaisNova()).current;
  /** A prévia que decidiu o caminho serve também ao diálogo de mandar, uma vez. */
  const lida = useRef<PreviaDaPergunta | null>(null);

  const carregar = useCallback(() => {
    setErro('');
    void ler(
      () => apiTaxasDoVale.previa(alvo),
      (p) => {
        lida.current = p;
        setPrevia(p);
      },
      (e) => setErro(handleApiError(e, FALHA)),
    );
  }, [alvo, ler]);
  useEffect(() => {
    carregar();
    return () => ler.invalidar();
  }, [carregar, ler]);

  // Ver a mensagem já muda a pergunta no servidor: guarda os números, ou pede a leitura da norma.
  const fechar = () => {
    if (previa) aoMudar();
    aoFechar();
  };

  const id = useRef('');
  id.current = previa?.id ?? '';
  const porta = useRef<PortaDoEnvio>({
    pin: apiTaxasDoVale.pin,
    previa: async () => {
      const p = lida.current ?? (await apiTaxasDoVale.previa(alvo));
      lida.current = null;
      if (p.tipo === 'mandar') return comoEnvio(p);
      // Enquanto a pessoa lia, o caminho mudou: este diálogo sai, e o de cima mostra o outro.
      setPrevia(p);
      return new Promise<PreviaDoEnvio>(() => undefined);
    },
    mandar: (corpo) => apiTaxasDoVale.enviar(corpo.itens[0].id, corpo),
    resolver: async (envioId, recebeu) => {
      const p = await apiTaxasDoVale.resolver(id.current, envioId, recebeu);
      return { envios: p.envio ? [p.envio] : [], avisos: [] };
    },
  }).current;

  if (previa?.tipo === 'mandar')
    return (
      <Mandar
        tipo="vale"
        itens={[{ id: previa.id }]}
        porta={porta}
        voltarPara={voltarPara}
        aoFechar={fechar}
        aoMandar={fechar}
      />
    );
  return (
    <Dialogo
      titulo={`Reclamar com a ${vale.operadora}`}
      aoFechar={fechar}
      fecharNoFundo={false}
      voltarPara={voltarPara}
      rodape={
        <>
          <Button type="button" variant="outline" className={BOTAO_DO_PE} data-foco-inicial onClick={fechar}>
            Fechar
          </Button>
          {previa?.tipo === 'copiar' && (
            <>
              <JaMandei
                id={previa.id}
                aoGuardar={() => {
                  aoMudar();
                  aoFechar();
                }}
              />
              <CopiarTexto texto={previa.texto} principal />
            </>
          )}
        </>
      }
    >
      <div className="space-y-4" data-perguntar={erro ? 'erro' : (previa?.tipo ?? 'lendo')}>
        {erro ? (
          <Falhou msg={`${erro} Nada foi mandado.`} tentar={carregar} />
        ) : !previa ? (
          <div aria-busy="true">
            <p className="sr-only" role="status">
              Preparando a mensagem…
            </p>
            <SkeletonList rows={3} />
          </div>
        ) : previa.tipo === 'espera' ? (
          <>
            <Faixa tom="info" titulo="A mensagem ainda não pode sair" aoVivo>
              {previa.frase}
            </Faixa>
            <Pares>
              {previa.norma && <Par rotulo="A norma">{previa.norma}</Par>}
              <Par rotulo="Última leitura">{previa.lidaEm ? diaBr(previa.lidaEm, hoje) : 'Ainda não foi lida'}</Par>
            </Pares>
          </>
        ) : (
          <>
            <Faixa tom="info" titulo="Esta, você manda" aoVivo>
              {previa.frase}
            </Faixa>
            <Pares>
              <Par rotulo="Assunto">{previa.assunto}</Par>
            </Pares>
            <TextoPronto id="pergunta-texto" texto={previa.texto} />
            <p className="break-words text-sm">Nenhum dado de cliente vai na mensagem. Depois de mandar, toque em &quot;Já mandei por fora&quot;.</p>
          </>
        )}
      </div>
    </Dialogo>
  );
}

/** A pessoa mandou ela mesma: começa a contar o prazo da resposta. */
export function JaMandei({ id, aoGuardar }: { id: string; aoGuardar: () => void }) {
  const [guardando, setGuardando] = useState(false);
  const guardar = async () => {
    if (guardando) return;
    setGuardando(true);
    try {
      const p = await apiTaxasDoVale.porFora(id);
      toast.success(p.frase ?? 'Guardado.', 9_000);
      aoGuardar();
    } catch (e) {
      setGuardando(false);
      toast.error(handleApiError(e, 'Não consegui guardar agora. Tente de novo.'), 9_000);
    }
  };
  return (
    <Button type="button" variant="outline" className={BOTAO_DO_PE} disabled={guardando} onClick={() => void guardar()}>
      {guardando ? 'Guardando…' : 'Já mandei por fora'}
    </Button>
  );
}
