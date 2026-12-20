'use client';

import { useState } from 'react';
import { Faixa, MandarPeloWhatsapp } from '@/components/convocacao/pecas';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { texto2 } from '@/components/ui/lista';
import { Dialogo } from '@/components/ui/sobreposto';
import { ApiError } from '@/lib/api';
import { apiContaDoDia, type ContaVista, type DuvidaDaConta } from '@/lib/api-conta-do-dia';
import { aQuem, deQuem } from './situacao';

// "RESPONDER NO WHATSAPP" a dúvida do recibo (protótipo `mockups/regem-contratacao-intermitente.html`, aba "Conta do dia",
// C:172–174 e C:182; o diálogo está fora dele): a resposta vai pelo número da loja e fica no histórico. A dúvida vista vai
// junto: se chegou outra no meio, o servidor recusa (V141). O que não saiu pela loja sai pelo WhatsApp de quem responde.

export function DialogoResponderDuvida({
  c,
  duvida,
  aoFechar,
  aoRespondida,
  aoRecusado,
}: {
  c: ContaVista;
  duvida: DuvidaDaConta;
  aoFechar: () => void;
  /** A resposta ficou gravada: a conta se relê ao fundo. */
  aoRespondida: () => void;
  aoRecusado: (frase: string) => void;
}) {
  const [resposta, setResposta] = useState('');
  const [erro, setErro] = useState<string | null>(null);
  const [gravando, setGravando] = useState(false);
  const [feito, setFeito] = useState<{ envio: string; motivo: string | null; waMe: string | null } | null>(null);
  const { primeiroNome, sexo } = c.pessoa;
  const texto = resposta.trim();

  async function mandar() {
    setGravando(true);
    setErro(null);
    try {
      setFeito(await apiContaDoDia.responderDuvida(c.convocacaoId, duvida.id, texto));
      aoRespondida();
    } catch (e) {
      const frase = e instanceof Error && e.message ? e.message : 'Não deu para mandar a resposta. Tente de novo.';
      if (e instanceof ApiError && [404, 409].includes(e.status)) {
        aoRecusado(frase);
        return;
      }
      setErro(frase);
    }
    setGravando(false);
  }

  const titulo = `Responder ${aQuem(primeiroNome, sexo)} no WhatsApp`;
  if (feito) {
    const saiu = feito.envio === 'enviado' || feito.envio === 'reservado';
    return (
      <Dialogo
        titulo={titulo}
        aoFechar={aoFechar}
        rodape={
          <Button type="button" onClick={aoFechar} data-foco-inicial>
            Fechar
          </Button>
        }
      >
        <div className="space-y-3 text-sm">
          <Faixa tom={saiu ? 'ok' : 'aviso'} titulo={saiu ? `Resposta mandada no WhatsApp ${deQuem(primeiroNome, sexo)}` : 'A resposta não saiu pelo WhatsApp da loja'}>
            Ela ficou no histórico da conta.
          </Faixa>
          {!saiu && <MandarPeloWhatsapp motivo={feito.motivo} waMe={feito.waMe} />}
        </div>
      </Dialogo>
    );
  }

  return (
    <Dialogo
      titulo={titulo}
      fecharNoFundo={false}
      aoFechar={() => !gravando && aoFechar()}
      rodape={
        <>
          <Button type="button" variant="outline" disabled={gravando} onClick={aoFechar}>
            Voltar
          </Button>
          <Button type="button" disabled={gravando || texto.length < 3 || texto.length > 500} onClick={() => void mandar()}>
            {gravando ? 'Mandando…' : 'Mandar a resposta'}
          </Button>
        </>
      }
    >
      <div className="space-y-4 text-sm">
        {erro && <Faixa tom="critico" titulo={erro} alerta />}
        <p className="m-0 break-words rounded-md bg-secondary px-3 py-2">&quot;{duvida.texto}&quot;</p>
        <div className="space-y-1">
          <Label htmlFor="conta-resposta">Resposta</Label>
          <textarea
            id="conta-resposta"
            value={resposta}
            maxLength={500}
            disabled={gravando}
            onChange={(e) => setResposta(e.target.value)}
            data-foco-inicial
            className="min-h-[96px] w-full min-w-0 rounded-md border border-input bg-card px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
        </div>
        <p className={`m-0 break-words text-xs ${texto2}`}>A resposta vai pelo WhatsApp da loja e fica no histórico da conta. O recibo continua pago.</p>
      </div>
    </Dialogo>
  );
}
