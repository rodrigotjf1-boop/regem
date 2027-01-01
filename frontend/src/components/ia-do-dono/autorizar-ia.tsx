'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Check, Info, Lock, TriangleAlert, X } from 'lucide-react';
import { ApiError, getCategoria, getNome, getToken, handleApiError, rotaInicial, sair } from '@/lib/api';
import { apiIaDoDono } from '@/lib/api-ia-do-dono';
import { dataInteira, oQueVe, pedidoDoEndereco, type AutorizacaoNaTela } from '@/lib/ia-do-dono';
import { guardarVoltaAutorizacao, limparVoltaAutorizacao } from '@/lib/volta-autorizacao';
import { Par, Pares } from '@/components/financeiro/contas/pecas';
import { AutorizarMoldura, CartaoCurto, Disco } from '@/components/integracoes/autorizar-moldura';
import { Button } from '@/components/ui/button';

// A IA PEDIU PARA LER A LOJA. Quem decide é o servidor: ele confere o pedido inteiro, só a pessoa da ligação responde, e o endereço de volta vem
// pronto de lá. O pedido que não confere nunca vira endereço: a página diz o que houve e fica no Regem.

type Recado = 'so_nuvem' | 'fechada' | 'nao_vale' | 'outra_pessoa' | 'nesta_ligacao';
type Estado =
  | { fase: 'lendo' }
  | { fase: 'recado'; qual: Recado; texto?: string }
  | { fase: 'erro'; msg: string }
  | { fase: 'escolha'; p: AutorizacaoNaTela; indo: boolean; erro: string }
  | { fase: 'voltando'; p: AutorizacaoNaTela; sim: boolean; irPara: string };

const NAO_ABRI = 'Não consegui abrir o pedido da sua IA agora.';
const titulo = 'font-display text-[19px] font-extrabold leading-tight sm:text-[22px]';
const RECADOS: Readonly<Record<Recado, { titulo: string; texto: string }>> = {
  so_nuvem: { titulo: 'Esta autorização é feita pela internet', texto: 'O servidor da loja não liga uma IA. Abra o Regem em app.dmsregem.com e comece de novo pela sua IA.' },
  fechada: { titulo: 'Esta parte ainda não abriu', texto: 'O Regem ainda não aceita a ligação com uma IA. Nada saiu daqui.' },
  nao_vale: { titulo: 'Este pedido não vale', texto: 'O pedido chegou incompleto, ou a ligação foi desligada. Nada saiu daqui. Comece de novo pela sua IA, com o endereço que o Regem criou.' },
  outra_pessoa: { titulo: 'Esta ligação é de outra pessoa', texto: 'Quem autoriza é ela, com a conta dela no Regem. Nada saiu daqui.' },
  nesta_ligacao: { titulo: 'Esta ligação não lê agora', texto: 'Nada saiu daqui.' },
};
/** O que o servidor recusou, e qual recado explica. Os três últimos levam a frase dele, que diz onde resolver. */
const RECUSAS: Readonly<Record<string, Recado>> = {
  PEDIDO_NAO_VALE: 'nao_vale',
  CAMPO_A_MAIS: 'nao_vale',
  LIGACAO_DE_OUTRA_PESSOA: 'outra_pessoa',
  SEM_ACESSO: 'nesta_ligacao',
  LIGACAO_PARADA: 'nesta_ligacao',
  LIGACAO_VENCIDA: 'nesta_ligacao',
};
const caminhoDaqui = () => `/autorizar-ia${window.location.search}`;

export function AutorizarIa() {
  const router = useRouter();
  const [estado, setEstado] = useState<Estado>({ fase: 'lendo' });
  const [quem, setQuem] = useState<string | null>(null);
  const ocupado = useRef(false);

  /** `null`: a sessão venceu, e o cliente da API já leva ao login. */
  const recusado = (e: unknown): Estado | null => {
    if (!(e instanceof ApiError)) return { fase: 'erro', msg: NAO_ABRI };
    if (e.status === 401) return null;
    const qual = e.code ? RECUSAS[e.code] : undefined;
    if (qual) return { fase: 'recado', qual, texto: qual === 'nesta_ligacao' ? e.message : undefined };
    if (e.status === 404) return { fase: 'recado', qual: 'fechada' };
    // Quem não é presidente nem gerente não tem ligação: a conta aberta neste navegador é de outra pessoa.
    return e.status === 403 ? { fase: 'recado', qual: 'outra_pessoa' } : { fase: 'erro', msg: handleApiError(e, NAO_ABRI) };
  };

  const carregar = useCallback(async () => {
    if (process.env.NEXT_PUBLIC_EDGE === '1') return setEstado({ fase: 'recado', qual: 'so_nuvem' });
    // Sem sessão, ou com ela vencida (a leitura devolve 401): o login traz de volta para cá.
    guardarVoltaAutorizacao(caminhoDaqui());
    if (!getToken()) return router.replace('/entrar');
    setQuem(getNome());
    setEstado({ fase: 'lendo' });
    try {
      const p = await apiIaDoDono.lerPedido(pedidoDoEndereco(window.location.search));
      limparVoltaAutorizacao();
      setEstado({ fase: 'escolha', p, indo: false, erro: '' });
    } catch (e) {
      const r = recusado(e);
      if (!r) return;
      limparVoltaAutorizacao();
      setEstado(r);
    }
  }, [router]);
  useEffect(() => {
    void carregar();
  }, [carregar]);

  async function responder(p: AutorizacaoNaTela, resposta: 'autorizar' | 'nao') {
    if (ocupado.current) return;
    ocupado.current = true;
    setEstado({ fase: 'escolha', p, indo: true, erro: '' });
    guardarVoltaAutorizacao(caminhoDaqui());
    try {
      const { irPara } = await apiIaDoDono.responder(pedidoDoEndereco(window.location.search), resposta);
      limparVoltaAutorizacao();
      setEstado({ fase: 'voltando', p, sim: resposta === 'autorizar', irPara });
      window.location.assign(irPara);
    } catch (e) {
      const r = recusado(e);
      if (!r) return;
      limparVoltaAutorizacao();
      // A resposta que se perdeu pode ser dada de novo: o código de antes, que ninguém usou, deixa de valer.
      setEstado(r.fase === 'erro' ? { fase: 'escolha', p, indo: false, erro: handleApiError(e, 'Não consegui responder agora. Tente de novo.') } : r);
    } finally {
      ocupado.current = false;
    }
  }

  async function trocarDeConta() {
    guardarVoltaAutorizacao(caminhoDaqui());
    await sair();
    router.replace('/entrar');
  }

  if (estado.fase === 'lendo')
    return (
      <AutorizarMoldura quem={quem}>
        <CartaoCurto papel="status">
          <Girando />
          <p className="text-secondary-foreground">Abrindo o pedido da sua IA…</p>
        </CartaoCurto>
      </AutorizarMoldura>
    );

  if (estado.fase === 'recado') {
    const r = RECADOS[estado.qual];
    return (
      <AutorizarMoldura quem={quem}>
        <CartaoCurto papel="alert">
          <Disco tom={estado.qual === 'nao_vale' ? 'perigo' : 'atencao'}>{estado.qual === 'outra_pessoa' ? <Lock aria-hidden="true" /> : estado.qual === 'nao_vale' ? <TriangleAlert aria-hidden="true" /> : <Info aria-hidden="true" />}</Disco>
          <h1 className={titulo}>{r.titulo}</h1>
          <p className="text-secondary-foreground">
            {estado.texto ? `${estado.texto} ` : ''}
            {r.texto}
          </p>
          {estado.qual !== 'so_nuvem' && (
            <div className="flex flex-wrap justify-center gap-2.5">
              <Button type="button" variant="outline" className="font-bold" onClick={() => router.replace(rotaInicial(getCategoria()))}>
                Ir para o Regem
              </Button>
              {estado.qual === 'outra_pessoa' && (
                <Button type="button" className="font-bold" onClick={() => void trocarDeConta()}>
                  Entrar com outra conta
                </Button>
              )}
            </div>
          )}
        </CartaoCurto>
      </AutorizarMoldura>
    );
  }

  if (estado.fase === 'erro')
    return (
      <AutorizarMoldura quem={quem}>
        <CartaoCurto papel="alert">
          <Disco tom="atencao">
            <TriangleAlert aria-hidden="true" />
          </Disco>
          <h1 className={titulo}>Não deu para abrir o pedido</h1>
          <p className="text-secondary-foreground">{estado.msg} Nada saiu daqui.</p>
          <Button type="button" variant="outline" className="font-bold" onClick={() => void carregar()}>
            Tentar de novo
          </Button>
        </CartaoCurto>
      </AutorizarMoldura>
    );

  const { p } = estado;
  if (estado.fase === 'voltando')
    return (
      <AutorizarMoldura quem={quem}>
        <CartaoCurto papel="status">
          <Disco tom={estado.sim ? 'ok' : 'atencao'}>{estado.sim ? <Check aria-hidden="true" /> : <X aria-hidden="true" />}</Disco>
          <h1 className={titulo}>{estado.sim ? `${p.nome} autorizado` : 'Nada saiu daqui'}</h1>
          <p className="text-secondary-foreground">{estado.sim ? 'Falta só terminar na sua IA.' : `O ${p.nome} não vai ler nada do Regem.`}</p>
          <span className="inline-flex items-center gap-2 font-semibold text-secondary-foreground">
            <Girando pequeno />
            Voltando ao {p.nome}…
          </span>
          <p className="text-[12.5px] text-muted-foreground">
            Se não voltar sozinho,{' '}
            <a className="font-bold text-foreground underline underline-offset-2" href={estado.irPara} rel="noreferrer">
              continue por aqui
            </a>
            .
          </p>
        </CartaoCurto>
      </AutorizarMoldura>
    );

  return (
    <AutorizarMoldura quem={quem}>
      <section aria-labelledby="autorizar-ia-titulo" className="w-full max-w-[560px] space-y-4 rounded-xl border border-border bg-card p-5 sm:p-6">
        <h1 id="autorizar-ia-titulo" className={titulo}>
          O {p.nome} quer ler a sua loja no Regem
        </h1>
        <Pares>
          {quem && <Par rotulo="Você entrou como">{quem}</Par>}
          <Par rotulo="Ela vê">{oQueVe(p.assuntos)}</Par>
          <Par rotulo="Onde">{p.onde}</Par>
          <Par rotulo="Até">{dataInteira(p.ate)}</Par>
          <Par rotulo="Você volta para">{p.volta}</Par>
        </Pares>
        <ul className="list-disc space-y-1 pl-5 text-sm">
          <li>Ela só consulta. Não muda, não paga e não aprova nada.</li>
          <li>Nome de cliente, dado da equipe e a venda do iFood não saem.</li>
          <li>O que ela ler fica com a empresa da IA, pelas regras dela.</li>
        </ul>
        <p className="text-sm text-secondary-foreground">Só autorize se foi você que começou a ligação, agora, no {p.nome}.</p>
        {estado.erro && (
          <p role="alert" className="rounded-[11px] border border-destructive/30 bg-destructive/10 px-3.5 py-3 text-sm font-semibold text-destructive">
            {estado.erro}
          </p>
        )}
        <div className="flex flex-wrap justify-end gap-2.5">
          <Button type="button" variant="outline" className="min-h-11 font-bold" disabled={estado.indo} onClick={() => void responder(p, 'nao')}>
            Não autorizar
          </Button>
          <Button type="button" className="min-h-11 font-bold" disabled={estado.indo} onClick={() => void responder(p, 'autorizar')}>
            {estado.indo ? 'Um instante…' : 'Autorizar'}
          </Button>
        </div>
      </section>
    </AutorizarMoldura>
  );
}

const Girando = ({ pequeno = false }: { pequeno?: boolean }) => (
  <span className={`${pequeno ? 'h-4 w-4' : 'h-5 w-5'} animate-spin rounded-full border-2 border-input border-t-foreground motion-reduce:animate-none`} aria-hidden="true" />
);
