'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ApiError, getCategoria, handleApiError } from '@/lib/api';
import { apiContas } from '@/lib/api-contas-a-pagar';
import { depoisDeMudarORecebe, type ComoRecebe } from '@/lib/contas-a-pagar';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { cn } from '@/lib/utils';
import { Button, buttonVariants } from '@/components/ui/button';
import { texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { Gaveta } from '@/components/ui/sobreposto';
import { useSabeDasCompras } from '@/components/compras/use-compras-ligadas';
import { useAvisarOPresidente } from '@/components/financeiro/contas/avisar';
import { BOTAO_DO_PE, ComTelefone, Faixa, Historico, Par, Pares, Secao } from '@/components/financeiro/contas/pecas';
import { DialogoDeMudarComoRecebe, DialogoDeMudarOContato } from './como-ele-recebe-dialogos';
import { ContatoPelasCompras } from './fornecedores/contato-pelas-compras';

// CADASTROS › FORNECEDORES › "COMO ELE RECEBE" (CB-7; protótipo `mockups/regem-contas-a-pagar.html`, aba "Fornecedor"): o contato para
// conferir, o CNPJ, a conta e o Pix com que o Regem compara cada cobrança, e a história de cada mudança. O gerente vê que a conta e o Pix
// estão cadastrados, sem os números. Nenhuma mudança que chega por mensagem, e-mail ou ligação vale: só a feita aqui, com o PIN.

type Estado = { tipo: 'carregando' } | { tipo: 'erro'; msg: string } | { tipo: 'fora'; msg: string } | { tipo: 'pronto'; f: ComoRecebe };

/** Uma cobrança dele está segurada: o que fazer, na ordem, antes de mexer no cadastro. */
function TemUmaSegurada({ f }: { f: ComoRecebe }) {
  const { telefone } = f.contato;
  return (
    <Faixa tom="critico" titulo="Mudança de conta por mensagem nunca vale">
      <p>O Regem não mudou nada neste cadastro. Tem uma cobrança dele segurada, porque quem recebe não confere com o que está aqui.</p>
      <ol className="mt-2 list-decimal space-y-1 pl-5">
        <li>
          {telefone ? (
            <>
              <b>
                <ComTelefone texto={`Ligue para ele no ${telefone}.`} />
              </b>{' '}
              É o número que já está aqui, nunca o da mensagem.
            </>
          ) : (
            <>
              <b>Fale com ele por um contato que você já tinha.</b> Nunca pelo número da mensagem.
            </>
          )}
        </li>
        <li>
          <b>Se ele confirmar, mude você, nesta tela.</b> &quot;Mudar como ele recebe&quot;, com o PIN de aprovação.
        </li>
        <li>
          <b>Se ele não sabe de nada, é golpe.</b> Descarte a cobrança em Financeiro › Contas a pagar.
        </li>
      </ol>
      <Link href={`/financeiro?conta=${encodeURIComponent(f.segurada ?? '')}`} className={cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'mt-3 h-auto min-h-9 whitespace-normal')}>
        Ver a cobrança segurada
      </Link>
    </Faixa>
  );
}

export function ComoEleRecebe({ id, nome, aoFechar, aoMudar }: { id: string; nome: string; aoFechar: () => void; aoMudar: () => void }) {
  const [estado, setEstado] = useState<Estado>({ tipo: 'carregando' });
  const [passo, setPasso] = useState<'mudar' | 'contato' | null>(null);
  const [feito, setFeito] = useState('');
  const { avisando, avisar } = useAvisarOPresidente();
  // Com as compras ligadas, o telefone e o e-mail são para onde vão os pedidos: só o presidente muda, e pela porta delas, que avisa o contato antigo.
  const pelasCompras = useSabeDasCompras();
  const mudaOContato = pelasCompras === false || (pelasCompras === true && getCategoria() === 'presidente');
  const ler = useRef(soAMaisNova()).current;

  const carregar = useCallback(() => {
    setEstado((e) => (e.tipo === 'pronto' ? e : { tipo: 'carregando' }));
    void ler(
      () => apiContas.comoRecebe(id),
      (f) => setEstado({ tipo: 'pronto', f }),
      (e) => setEstado(e instanceof ApiError && e.status === 404 ? { tipo: 'fora', msg: handleApiError(e, 'Este fornecedor não está mais no cadastro.') } : { tipo: 'erro', msg: handleApiError(e, 'Não consegui abrir este fornecedor agora.') }),
    );
  }, [id, ler]);
  useEffect(() => {
    carregar();
    return () => ler.invalidar();
  }, [carregar, ler]);

  let corpo: React.ReactNode;
  if (estado.tipo === 'carregando')
    corpo = (
      <div aria-busy="true">
        <p className="sr-only" role="status">
          Carregando o fornecedor…
        </p>
        <SkeletonList rows={4} />
      </div>
    );
  else if (estado.tipo !== 'pronto')
    corpo = (
      <div role="alert" className="space-y-3 text-sm">
        <p className="break-words">{estado.msg}</p>
        {estado.tipo === 'erro' && (
          <Button type="button" variant="outline" onClick={carregar}>
            Tentar de novo
          </Button>
        )}
      </div>
    );
  else {
    const { f } = estado;
    const presidente = f.acoes.includes('mudar');
    corpo = (
      <div className="space-y-4" data-como-recebe={presidente ? 'presidente' : 'gerente'}>
        <p className={`break-words text-sm ${texto2}`}>{f.sobre}</p>
        {feito && (
          <Faixa tom="ok" titulo="Mudado agora, com o seu PIN de aprovação" aoVivo>
            {feito}
          </Faixa>
        )}
        {f.segurada && <TemUmaSegurada f={f} />}
        {f.mudouSemPin.map((m) => (
          <Faixa key={m.campo} tom="aviso">
            {m.texto}
          </Faixa>
        ))}
        <Secao titulo="Contato">
          <Pares>
            <Par rotulo="Quem atende">{f.contato.quemAtende ?? 'Não informado'}</Par>
            <Par rotulo="Telefone">
              {f.contato.telefone ?? 'Não informado'}
              {f.contato.telefone && <span className={`block text-xs ${texto2}`}>É o número que o Mister manda você ligar para conferir um boleto.</span>}
            </Par>
            <Par rotulo="E-mail">{f.contato.email ?? 'Não informado'}</Par>
          </Pares>
          {f.acoes.includes('contato') && mudaOContato && (
            <Button type="button" variant="outline" size="sm" className={BOTAO_DO_PE} onClick={() => setPasso('contato')}>
              Mudar o telefone ou o e-mail
            </Button>
          )}
        </Secao>
        <Secao titulo="Como ele recebe">
          {!presidente && <p className="break-words text-sm">🔒 Só o presidente muda, na tela, com o PIN de aprovação.</p>}
          <Pares>
            <Par rotulo="CNPJ">{f.recebe.cnpj ?? 'Não informado'}</Par>
            <Par rotulo="Conta">
              {f.recebe.conta ?? 'Não cadastrada'}
              {f.recebe.contaDeAntes && <span className={`block text-xs ${texto2}`}>{f.recebe.contaDeAntes}</span>}
            </Par>
            <Par rotulo="Chave Pix">{f.recebe.pix ?? 'Não cadastrada'}</Par>
            {f.recebe.bancosDosBoletos && (
              <Par rotulo="Bancos dos boletos dele">
                {f.recebe.bancosDosBoletos}
                {f.recebe.bancosVistos && <span className={`block text-xs ${texto2}`}>{f.recebe.bancosVistos}</span>}
              </Par>
            )}
          </Pares>
          <p className={`break-words text-xs ${texto2}`}>
            {presidente
              ? 'Esses dados ficam só na nuvem e nunca vão à conversa do WhatsApp. O Mister diz só "confere" ou "não confere", e por quê.'
              : 'O gerente vê que a conta e o Pix estão cadastrados, sem os números. Se um fornecedor pedir para mudar, o caminho é avisar o presidente.'}
          </p>
          {presidente && (
            <Button type="button" size="sm" className={BOTAO_DO_PE} onClick={() => setPasso('mudar')}>
              Mudar como ele recebe
            </Button>
          )}
          {f.acoes.includes('avisar_presidente') && (
            <Button type="button" variant="outline" size="sm" className={BOTAO_DO_PE} disabled={avisando} onClick={() => void avisar(() => apiContas.avisarQuePediram(f.id))}>
              Avisar o presidente
            </Button>
          )}
        </Secao>
        {f.oQueMudou.length > 0 && (
          <Secao titulo="O que mudou">
            <Historico itens={f.oQueMudou} />
          </Secao>
        )}
      </div>
    );
  }

  const dialogo = {
    aoFechar: () => setPasso(null),
    aoReler: () => {
      carregar();
      aoMudar();
    },
  };
  return (
    <>
      <Gaveta
        titulo={`${pelasCompras ? 'Como ele recebe: ' : ''}${estado.tipo === 'pronto' ? estado.f.nome : nome}`}
        aoFechar={aoFechar}
        fecharNoFundo
        rodape={
          <Button type="button" variant="outline" onClick={aoFechar}>
            Fechar
          </Button>
        }
      >
        {corpo}
      </Gaveta>
      {passo === 'mudar' && estado.tipo === 'pronto' && (
        <DialogoDeMudarComoRecebe
          {...dialogo}
          f={estado.f}
          aoMudar={(novo) => {
            ler.invalidar();
            setEstado({ tipo: 'pronto', f: novo });
            setFeito(depoisDeMudarORecebe(novo));
            aoMudar();
          }}
        />
      )}
      {passo === 'contato' && pelasCompras && (
        <ContatoPelasCompras id={id} nome={nome} aoFechar={dialogo.aoFechar} aoMudar={dialogo.aoReler} />
      )}
      {passo === 'contato' && !pelasCompras && estado.tipo === 'pronto' && (
        <DialogoDeMudarOContato
          {...dialogo}
          f={estado.f}
          aoMudar={(novo) => {
            ler.invalidar();
            setEstado({ tipo: 'pronto', f: novo });
            setFeito('');
            aoMudar();
          }}
        />
      )}
    </>
  );
}
