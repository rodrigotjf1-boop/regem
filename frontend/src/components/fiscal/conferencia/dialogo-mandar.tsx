'use client';

import { useEffect, useId, useState } from 'react';
import { Button, buttonVariants } from '@/components/ui/button';
import { Dialogo } from '@/components/ui/sobreposto';
import { handleApiError } from '@/lib/api';
import { apiConferenciaFiscal, type Planilha } from '@/lib/api-conferencia-fiscal';
import { baixarAnexo } from '@/lib/anexo-do-servidor';
import type { ContadorDaEmpresa, Mandado, Visto } from '@/lib/conferencia-fiscal';
import { uuid } from '@/lib/uuid';
import { Faixa } from './faixa';
import { QuemEOContador } from './quem-e-o-contador';
import { useEnvio } from './use-envio';

type Porta = 'whatsapp' | 'planilha';

/**
 * "Mandar ao contador" (FR-5): a mensagem pronta e a planilha. Baixar a planilha não marca nada; "Mandar pelo WhatsApp" e "Já mandei a
 * planilha" registram que a lista foi. O WhatsApp abre com o texto, e a planilha a pessoa anexa: o link não leva arquivo.
 */
export function DialogoMandar({ itens: doServidor, mensagem, contador, aoFechar, aoMudar, voltarPara }: {
  itens: Visto[];
  mensagem: string;
  contador: ContadorDaEmpresa | null;
  aoFechar: () => void;
  aoMudar: () => void;
  voltarPara: string;
}) {
  const [itens] = useState(doServidor);
  const [texto] = useState(mensagem);
  // Uma chave para cada forma: a mesma chave com outra forma é outro pedido, e o servidor recusa.
  const [chaves] = useState<Record<Porta, string>>(() => ({ whatsapp: uuid(), planilha: uuid() }));
  const [baixou, setBaixou] = useState(false);
  const [baixando, setBaixando] = useState(false);
  const [erroDaPlanilha, setErroDaPlanilha] = useState('');
  const [mandado, setMandado] = useState<(Mandado & { por: Porta }) | null>(null);
  const envio = useEnvio(aoMudar, aoFechar);
  const idDaFaixa = useId();
  useEffect(() => {
    if (mandado) document.getElementById(idDaFaixa)?.focus();
  }, [mandado, idDaFaixa]);

  const baixar = async (ler: () => Promise<Planilha>) => {
    if (baixando) return;
    setBaixando(true);
    setErroDaPlanilha('');
    try {
      const { blob, nome } = await ler();
      baixarAnexo(blob, nome);
      setBaixou(true);
    } catch (e) {
      setErroDaPlanilha(handleApiError(e, 'Não consegui baixar a planilha agora.'));
    } finally {
      setBaixando(false);
    }
  };
  const mandar = (por: Porta) =>
    void envio.enviar(() => apiConferenciaFiscal.mandar(chaves[por], por, itens), {
      // O resultado aparece no próprio diálogo, com o link da conversa: um aviso por cima só repetiria.
      avisar: () => {},
      aoDarCerto: (r) => setMandado({ ...r, por }),
    });

  const n = itens.length;
  const comprido = 'h-auto min-h-11 whitespace-normal';

  if (mandado)
    return (
      <Dialogo
        titulo="Mandar ao contador"
        aoFechar={aoFechar}
        voltarPara={voltarPara}
        rodape={
          <>
            <Button type="button" variant="outline" className={comprido} disabled={baixando} onClick={() => void baixar(() => apiConferenciaFiscal.planilhaDaLista(mandado.lista.id))}>
              {baixando ? 'Baixando…' : 'Baixar a planilha'}
            </Button>
            <Button type="button" onClick={aoFechar}>
              Fechar
            </Button>
          </>
        }
      >
        <div className="space-y-4 text-sm">
          <Faixa id={idDaFaixa} tom="ok" titulo="Mandado ao contador" texto="Quando ele responder, marque aqui." />
          {mandado.por === 'whatsapp' && (
            <div className="space-y-2">
              <a href={mandado.whatsapp} target="_blank" rel="noopener noreferrer" className={buttonVariants({ className: comprido })}>
                Abrir a conversa no WhatsApp
                <span className="sr-only"> (abre em outra aba)</span>
              </a>
              <p>
                A mensagem já vai escrita{contador && !contador.temWhatsapp ? ', e você escolhe a conversa' : ''}. Baixe a planilha e anexe na
                conversa: o WhatsApp não leva o arquivo sozinho.
              </p>
            </div>
          )}
          {erroDaPlanilha && <Faixa tom="critico" texto={erroDaPlanilha} alerta />}
        </div>
      </Dialogo>
    );

  return (
    <Dialogo
      titulo={n === 1 ? 'Mandar 1 produto ao contador?' : `Mandar ${n} produtos ao contador?`}
      aoFechar={aoFechar}
      fecharNoFundo={false}
      voltarPara={voltarPara}
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar} disabled={envio.enviando}>
            Voltar
          </Button>
          <Button
            type="button"
            variant="outline"
            className={comprido}
            disabled={baixando || envio.enviando}
            onClick={() => void baixar(() => apiConferenciaFiscal.planilhaDosProdutos(itens))}
          >
            {baixando ? 'Baixando…' : 'Baixar a planilha'}
          </Button>
          {baixou && (
            <Button type="button" variant="outline" className={comprido} disabled={envio.enviando} onClick={() => mandar('planilha')}>
              Já mandei a planilha
            </Button>
          )}
          <Button type="button" className={comprido} disabled={envio.enviando} onClick={() => mandar('whatsapp')}>
            {envio.enviando ? 'Mandando…' : 'Mandar pelo WhatsApp'}
          </Button>
        </>
      }
    >
      <div className="space-y-4 text-sm">
        <QuemEOContador contador={contador} />
        {contador && (
          <p>
            <b>Vai junto:</b> {contador.vaiJunto}
          </p>
        )}
        <div className="space-y-1">
          <label htmlFor="mandar-mensagem" className="text-sm font-medium text-foreground">
            A mensagem
          </label>
          <textarea
            id="mandar-mensagem"
            readOnly
            rows={6}
            value={texto}
            className="w-full rounded-md border border-input bg-secondary px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
        </div>
        {baixou && <p role="status">Planilha baixada. Se você mandar por outro caminho, toque em &quot;Já mandei a planilha&quot;.</p>}
        {erroDaPlanilha && <Faixa tom="critico" texto={erroDaPlanilha} alerta />}
        {envio.erro && <Faixa tom="critico" texto={envio.erro} alerta />}
      </div>
    </Dialogo>
  );
}
