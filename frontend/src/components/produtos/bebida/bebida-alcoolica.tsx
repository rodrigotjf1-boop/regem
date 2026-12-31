'use client';

import { getCategoria, podePerm } from '@/lib/api';
import { apiBebida } from '@/lib/api-bebida';
import { faixa, lugares, titulo, type QuadroDaBebida } from '@/lib/bebida-pela-internet';
import { VEEM_OS_APLICATIVOS } from '@/lib/lojas-nos-aplicativos';
import { Bloco } from '@/components/conciliacao/quadro';
import { Falhou, useLeitura } from '@/components/financeiro/contas/leitura';
import { Faixa } from '@/components/financeiro/contas/pecas';
import { Card } from '@/components/ui/card';
import { Selo, texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { NO_SERVIDOR_DA_LOJA } from '@/components/ui/so-pela-nuvem';
import { AjustesDaBebida } from './ajustes-da-bebida';
import { EscolhaDaBebidaPelaInternet, ID_DO_TITULO } from './escolha-da-bebida';
import { ListaDasBebidas } from './lista-das-bebidas';

// CADASTROS › CARDÁPIO › BEBIDA ALCOÓLICA (protótipo `mockups/regem-lojas-nos-aplicativos.html`, "Bebida pela internet", AP-12 e AP-13; migs 661 e
// 666): que produto é bebida com álcool, onde cada uma é vendida e o que o cardápio digital faz quando a regra começar. O salão, o balcão, a mesa, o
// totem, o iFood e a 99 não mudam.

const NAO_DEU = 'Não consegui abrir as bebidas agora. Nada mudou.';

/** A aba existe para esta pessoa? Só pela internet: a escolha e o cardápio digital vivem na nuvem. Quem recusa de verdade é o servidor. */
export const veABebida = (): boolean => !NO_SERVIDOR_DA_LOJA && VEEM_OS_APLICATIVOS.includes(getCategoria() ?? '') && podePerm('loja');

export function BebidaAlcoolica() {
  const { l, carregar, trocar } = useLeitura(apiBebida.quadro, 0, NAO_DEU);
  if (l.tipo === 'lendo')
    return (
      <div aria-busy="true">
        <p className="sr-only" role="status">
          Carregando as bebidas
        </p>
        <SkeletonList rows={5} />
      </div>
    );
  // Fora do formato vale como falha: esta aba mora numa tela que é de todos, e não pode levá-la junto.
  if (l.tipo === 'erro' || !Array.isArray(l.v?.bebidas))
    return (
      <Card className="p-4">
        <Falhou msg={l.tipo === 'erro' ? l.msg : NAO_DEU} tentar={carregar} />
      </Card>
    );
  const q = l.v;
  return (
    <div className="space-y-4">
      {l.velha && (
        <Card className="p-4">
          <Falhou msg={`${l.velha} A tela é a da leitura de antes.`} tentar={carregar} />
        </Card>
      )}
      <Alto q={q} />
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
        <EmCadaLugar q={q} />
        <div className="space-y-4">
          <EscolhaDaBebidaPelaInternet key={q.versao} q={q} aoFeito={trocar} reler={carregar} />
          <ComoOClienteVe q={q} />
        </div>
      </div>
      <ListaDasBebidas q={q} aoFeito={trocar} reler={carregar} />
      <OpcoesSemProduto q={q} />
      {q.presidente && <AjustesDaBebida q={q} aoFeito={trocar} />}
    </div>
  );
}

function Alto({ q }: { q: QuadroDaBebida }) {
  const f = faixa(q);
  return (
    <>
      <div>
        <h2 id={ID_DO_TITULO} tabIndex={-1} className="break-words font-display text-lg font-bold outline-none">
          Bebida alcoólica pela internet
        </h2>
        <p className={`break-words text-sm ${texto2}`} role="status">
          {titulo(q)}
          {q.loja ? ` · ${q.loja}` : ''}
        </p>
      </div>
      {f && (
        <Faixa tom={f.tom} titulo={f.titulo}>
          {f.texto}
        </Faixa>
      )}
    </>
  );
}

function EmCadaLugar({ q }: { q: QuadroDaBebida }) {
  return (
    <Bloco titulo="Como fica em cada lugar">
      <ul className="divide-y divide-border text-sm">
        {lugares(q).map((l) => (
          <li key={l.lugar} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3 first:pt-0 last:pb-0">
            <div className="min-w-0 flex-1 basis-56">
              <b className="block break-words">{l.lugar}</b>
              <span className="block break-words">{l.texto}</span>
            </div>
            <Selo tom={l.tom}>{l.selo}</Selo>
          </li>
        ))}
      </ul>
      {q.via.pedeDocumento && <p className={`break-words text-sm ${texto2}`}>Na via do entregador sai: &quot;{q.via.texto}&quot;</p>}
    </Bloco>
  );
}

/** A frase é a que o cardápio digital mostra: vem do servidor, a mesma. */
function ComoOClienteVe({ q }: { q: QuadroDaBebida }) {
  const exemplo = q.bebidas.find((b) => b.situacao === 'net' && b.noDigital);
  if (!exemplo) return null;
  return (
    <Bloco titulo="Como o cliente vê">
      <div className="min-w-0 rounded-md border border-border bg-secondary p-3 text-sm">
        <b className="block break-words">{q.como === 'fora' ? 'Bebidas alcoólicas' : exemplo.nome}</b>
        <span className="block break-words">{q.cliente}</span>
      </div>
    </Bloco>
  );
}

/** A opção de um grupo ("Escolha a bebida") que não aponta produto nenhum: a regra não tem como valer para ela. */
function OpcoesSemProduto({ q }: { q: QuadroDaBebida }) {
  const { total, primeiras } = q.opcoesSoltas;
  if (!total) return null;
  return (
    <Faixa tom="aviso" titulo={total === 1 ? '1 opção com nome de bebida não está ligada a um produto' : `${total} opções com nome de bebida não estão ligadas a um produto`}>
      <p className="break-words">Nelas a regra não vale. Na aba Opções, ponha em cada uma o código PDV do produto.</p>
      <ul className="mt-2 list-disc space-y-1 pl-5">
        {primeiras.map((o, i) => (
          <li key={`${i} ${o.nome}`} className="break-words">
            {o.nome}, em {o.produto}
          </li>
        ))}
        {total > primeiras.length && <li>E mais {total - primeiras.length}.</li>}
      </ul>
    </Faixa>
  );
}
