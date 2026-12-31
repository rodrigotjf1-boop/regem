'use client';

import { apiCampanhasComTeto } from '@/lib/api-campanhas-com-teto';
import { noDia, oQueMudou, pessoas, porQueParou, type PropostaAberta } from '@/lib/campanhas-com-teto';
import { emReais } from '@/lib/conciliacao';
import { toast } from '@/lib/toast';
import { BOTAO_DO_PE, Faixa } from '@/components/financeiro/contas/pecas';
import { Button } from '@/components/ui/button';
import { useEnvioDaCampanha } from './envio';
import { ARecusa } from './pecas';

// O PREÇO DA MENSAGEM é o que a loja cobra: quando o prato muda de preço ou sai do cardápio, a mensagem que o anuncia não sai. Aqui a gaveta diz o que
// mudou e, para o presidente, põe o preço novo no texto com um toque.

type DaGaveta = { c: PropostaAberta; presidente: boolean; aoFeito: () => void; aoReler: () => void };

/** O toque que resolve: o preço de agora no texto ou, quando a mensagem voltou a valer, a mesma mensagem de novo na espera. */
function OToque({ c, aoFeito, aoReler }: Omit<DaGaveta, 'presidente'>) {
  const envio = useEnvioDaCampanha({ aoReler });
  const m = c.mudou;
  if (m?.tipo === 'fora') return null;
  const fazer = () =>
    void envio.mandar(
      () => (m ? apiCampanhasComTeto.usarOPreco(c.id, c.versao, m.para) : apiCampanhasComTeto.mudarOTexto(c.id, c.versao, c.mensagem)),
      () => {
        toast.success(m ? 'O texto já diz o preço novo.' : 'Voltou para a espera.');
        aoFeito();
      },
      { falha: 'Não consegui guardar o texto agora.', semResposta: 'Não sei se ficou guardado. Toque de novo: nada se repete.' },
    );
  return (
    <div className="mt-2 space-y-2">
      <Button type="button" size="sm" variant="outline" className={BOTAO_DO_PE} disabled={envio.indo} onClick={fazer}>
        {envio.indo ? 'Um instante…' : m ? `Usar ${emReais(m.para)} no texto` : 'Propor de novo'}
      </Button>
      <ARecusa recusa={envio.recusa} />
    </div>
  );
}

/** O que mudou no prato desde que a mensagem foi escrita, em cada situação. Sem mudança, nada. */
export function OPrecoDaMensagem({ c, presidente, aoFeito, aoReler }: DaGaveta) {
  const { mudou, parou } = c;
  const toque = presidente && <OToque c={c} aoFeito={aoFeito} aoReler={aoReler} />;
  if (c.sit === 'mandada')
    return (
      parou && (
        <Faixa tom="aviso" titulo="Ela parou no meio">
          {porQueParou(parou)}. {parou.faltavam === 1 ? '1 pessoa que faltava não recebeu.' : `As ${parou.faltavam} pessoas que faltavam não receberam.`}
        </Faixa>
      )
    );
  if (c.sit === 'nao_saiu')
    return (
      <Faixa tom="aviso" titulo="Ela não saiu">
        <span className="block">{parou && `${porQueParou(parou)} antes da hora. `}Ninguém recebeu, e o lugar no teto voltou.</span>
        {!mudou && <span className="block">O que a mensagem diz já vale outra vez.</span>}
        {mudou?.tipo === 'fora' && <span className="block">Volte a vender o prato, ou mude o texto.</span>}
        {toque}
      </Faixa>
    );
  if (!mudou) return null;
  if (c.sit === 'marcada')
    return (
      <Faixa tom="aviso" titulo="Assim ela não sai">
        {oQueMudou(mudou)}. Se continuar assim na hora, ninguém recebe, e ela volta para {presidente ? 'você' : 'o presidente'} decidir.
      </Faixa>
    );
  return (
    <Faixa tom="aviso" titulo={mudou.tipo === 'preco' ? 'O preço mudou' : 'O prato saiu do cardápio'}>
      <span className="block">
        {oQueMudou(mudou)}. {mudou.tipo === 'preco' ? 'A mensagem ainda diz o preço de antes, e não sai assim.' : 'Volte a vender, ou mude o texto.'}
      </span>
      {toque}
    </Faixa>
  );
}

/** Quando a que não saiu ia sair. */
export function QuandoIaSair({ c, hoje }: { c: PropostaAberta; hoje: string }) {
  return (
    <p className="break-words">
      Ia sair {noDia(c.quando.dia, hoje)}, às {c.quando.hora}
      {c.quantos !== null && `, para ${pessoas(c.quantos)}`}.
    </p>
  );
}
