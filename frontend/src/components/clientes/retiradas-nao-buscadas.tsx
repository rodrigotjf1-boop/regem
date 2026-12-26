'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Eye, Lock, LockOpen } from 'lucide-react';
import { api, getCategoria, handleApiError } from '@/lib/api';
import { toast } from '@/lib/toast';
import { hojeNaLoja } from '@/lib/hoje-na-loja';
import { Button, buttonVariants } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Dialogo, Gaveta } from '@/components/ui/sobreposto';
import { FiltroBusca, Filtros, ListaDados, NomeComApoio, Selo, semAcento, Situacoes, texto2, TituloLista, Vazio } from '@/components/ui/lista';
import { useLeitura } from '@/components/financeiro/contas/leitura';
import {
  diaDaRetirada,
  motivoDaLinha,
  ondeEstaBloqueado,
  oQueAindaPode,
  quemE,
  SITUACOES_DA_RETIRADA,
  telefoneComDdd,
  type LinhaDaRetirada,
  type ListaDaRetirada,
} from '@/lib/retiradas-nao-buscadas';

// CLIENTES › RETIRADAS NÃO BUSCADAS (pedido do dono, 26/12/2026: "um local nos clientes onde vão ficar os bloqueados com seus
// motivos, e onde estão bloqueados"; mig 629; protótipo `mockups/regem-retirada-nao-buscada.html`). Quem está bloqueado, por quê e
// onde o bloqueio vale, com o histórico e o "Liberar" e o "Bloquear" (gerente e presidente, com o motivo — o servidor confere).

const emReais = (n: number) => Number(n || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const TOM = { bloqueado: 'critico', alerta: 'aviso', atencao: 'aviso', liberado: 'ok' } as const;
const rotuloDe = (l: LinhaDaRetirada) => SITUACOES_DA_RETIRADA.find((s) => s.v === l.situacao)?.um ?? l.situacao;
const chaveDe = (l: LinhaDaRetirada) => `${l.chave}|${l.unidadeId ?? ''}`;

type Decidindo = { situacao: 'liberado' | 'bloqueado'; linha: LinhaDaRetirada | null };

export function RetiradasNaoBuscadas() {
  const [vez, setVez] = useState(0);
  const { l, carregar } = useLeitura<ListaDaRetirada>(() => api.retiradasNaoBuscadas(), vez, 'Não consegui ler a lista agora.');
  const [situacao, setSituacao] = useState(0); // abre nos bloqueados
  const [busca, setBusca] = useState('');
  const [aberta, setAberta] = useState<string | null>(null);
  const [decidindo, setDecidindo] = useState<Decidindo | null>(null);
  // A categoria e o dia só existem no navegador: lidos depois de montar (V35).
  const [decide, setDecide] = useState(false);
  const [hoje, setHoje] = useState('');
  useEffect(() => {
    setDecide(['presidente', 'gerente'].includes(String(getCategoria())));
    setHoje(hojeNaLoja());
  }, []);

  const lista = l.tipo === 'ok' ? l.v : null;
  const linhas = lista?.linhas ?? [];
  const procura = semAcento(busca);
  const numero = busca.replace(/\D/g, '');
  const achadas = linhas.filter((r) => !procura || semAcento(r.nome ?? '').includes(procura) || (numero.length >= 3 && r.telefone.includes(numero)));
  const naTela = situacao < 0 ? achadas : achadas.filter((r) => r.situacao === SITUACOES_DA_RETIRADA[situacao].v);
  const linhaAberta = aberta ? (linhas.find((r) => chaveDe(r) === aberta) ?? null) : null;
  const limpar = () => {
    setBusca('');
    setSituacao(-1);
  };

  return (
    <section aria-labelledby="t-retiradas-nao-buscadas" className="space-y-4">
      <TituloLista
        id="t-retiradas-nao-buscadas"
        titulo="Retiradas não buscadas"
        total={linhas.length}
        mostrando={naTela.length}
        um="cliente"
        varios="clientes"
        extra={lista ? `últimos ${Math.round(lista.dias / 30)} meses` : undefined}
        semLeitura={!lista}
      >
        {decide && (
          <Button type="button" variant="outline" onClick={() => setDecidindo({ situacao: 'bloqueado', linha: null })}>
            Bloquear um telefone
          </Button>
        )}
      </TituloLista>
      <p className={`max-w-3xl text-sm ${texto2}`}>
        Quem pediu para retirar, o pedido ficou pronto e ninguém veio. Conta o pedido cancelado com o motivo “O cliente não veio buscar”. O bloqueio
        automático e quantos pedidos bloqueiam ficam em Delivery › Configurações › Atendimento.
      </p>

      {l.tipo === 'erro' ? (
        <Card role="alert" className="space-y-3 p-6 text-center">
          <p className="font-semibold">Não consegui ler a lista agora</p>
          <p className={`text-sm ${texto2}`}>{l.msg} Os bloqueios continuam valendo.</p>
          <Button type="button" variant="outline" onClick={carregar}>
            Tentar de novo
          </Button>
        </Card>
      ) : l.tipo === 'lendo' ? (
        <Card className={`p-6 text-sm ${texto2}`} role="status">
          Lendo a lista…
        </Card>
      ) : (
        <>
          {l.velha && (
            <p role="alert" className="rounded-md border border-warn/40 bg-warn/10 px-3 py-2 text-sm">
              Não consegui reler agora: {l.velha} A lista é a da última leitura.
            </p>
          )}
          {l.v.cortada && (
            <p role="status" className="rounded-md border border-border bg-secondary px-3 py-2 text-sm">
              São muitos clientes: aparecem todos os bloqueados e quem deixou mais pedidos sem buscar.
            </p>
          )}
          <Situacoes base={achadas} opcoes={SITUACOES_DA_RETIRADA.map((s) => ({ rotulo: s.rotulo, filtro: (r: LinhaDaRetirada) => r.situacao === s.v, tom: s.tom }))} valor={situacao} aoMudar={setSituacao} />
          <Filtros>
            <FiltroBusca id="busca-retiradas" valor={busca} aoMudar={setBusca} placeholder="Nome ou telefone" />
          </Filtros>
          {naTela.length ? (
            <ListaDados
              legenda="Clientes que deixaram retirada sem buscar, com o motivo e onde estão bloqueados"
              linhas={naTela}
              chave={chaveDe}
              nome={quemE}
              colunas={[
                {
                  titulo: 'Cliente',
                  celula: (r) => (
                    <NomeComApoio nome={quemE(r)} apoio={r.nome ? telefoneComDdd(r.telefone) : 'Sem nome no cadastro'}>
                      <Selo tom={TOM[r.situacao]}>{rotuloDe(r)}</Selo>
                    </NomeComApoio>
                  ),
                },
                {
                  titulo: 'Motivo',
                  inteira: true,
                  celula: (r) => {
                    const m = motivoDaLinha(r, l.v.dias, hoje);
                    return <NomeComApoio nome={m.titulo} apoio={m.apoio} />;
                  },
                },
                {
                  titulo: 'Bloqueado onde',
                  inteira: true,
                  celula: (r) => {
                    const o = ondeEstaBloqueado(r);
                    return o.apoio ? <NomeComApoio nome={o.titulo} apoio={o.apoio} /> : <span className={texto2}>{o.titulo}</span>;
                  },
                },
              ]}
              acoes={(r) => [
                { rotulo: 'Ver', icone: Eye, aoClicar: () => setAberta(chaveDe(r)) },
                ...(decide
                  ? r.situacao === 'bloqueado'
                    ? [{ rotulo: 'Liberar', icone: LockOpen, tom: 'primaria' as const, aoClicar: () => setDecidindo({ situacao: 'liberado', linha: r }) }]
                    : [{ rotulo: 'Bloquear', icone: Lock, tom: 'perigo' as const, aoClicar: () => setDecidindo({ situacao: 'bloqueado', linha: r }) }]
                  : []),
              ]}
            />
          ) : busca ? (
            <Vazio aoLimpar={limpar} />
          ) : (
            <Vazio>
              {situacao === 0 ? (
                <span>
                  <b className="block text-foreground">Nenhum cliente bloqueado</b>
                  Quem chegar ao limite de retiradas sem buscar aparece aqui, com o motivo e onde o bloqueio vale.
                </span>
              ) : linhas.length ? (
                'Ninguém nesta situação.'
              ) : (
                'Ninguém deixou retirada sem buscar.'
              )}
            </Vazio>
          )}
        </>
      )}

      {linhaAberta && (
        <Gaveta
          titulo={quemE(linhaAberta)}
          aoFechar={() => setAberta(null)}
          rodape={
            <>
              <Link href={`/clientes?busca=${encodeURIComponent(linhaAberta.telefone)}`} className={buttonVariants({ variant: 'outline' })}>
                Abrir a ficha
              </Link>
              {decide && (
                <Button
                  type="button"
                  variant={linhaAberta.situacao === 'bloqueado' ? 'default' : 'destructive'}
                  onClick={() => setDecidindo({ situacao: linhaAberta.situacao === 'bloqueado' ? 'liberado' : 'bloqueado', linha: linhaAberta })}
                >
                  {linhaAberta.situacao === 'bloqueado' ? 'Liberar' : 'Bloquear'}
                </Button>
              )}
            </>
          }
        >
          <ConteudoDaGaveta r={linhaAberta} dias={lista?.dias ?? 180} hoje={hoje} />
        </Gaveta>
      )}
      {decidindo && (
        <Decidir
          d={decidindo}
          aoFechar={() => setDecidindo(null)}
          aoDecidir={() => {
            setDecidindo(null);
            setVez((n) => n + 1);
          }}
        />
      )}
    </section>
  );
}

function ConteudoDaGaveta({ r, dias, hoje }: { r: LinhaDaRetirada; dias: number; hoje: string }) {
  const m = motivoDaLinha(r, dias, hoje);
  const onde = ondeEstaBloqueado(r);
  return (
    <div className="space-y-5 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <Selo tom={TOM[r.situacao]}>{r.situacao === 'bloqueado' ? 'Bloqueado para retirada' : rotuloDe(r)}</Selo>
        <span className={texto2}>{telefoneComDdd(r.telefone)}</span>
      </div>
      <div>
        <h3 className="font-display text-base font-bold">Motivo</h3>
        <p className="mt-1 break-words font-semibold">{m.titulo}</p>
        {m.apoio && <p className={`break-words ${texto2}`}>{m.apoio}</p>}
      </div>
      <div>
        <h3 className="font-display text-base font-bold">Bloqueado onde</h3>
        <p className="mt-1 break-words font-semibold">{onde.titulo}</p>
        {onde.apoio && <p className={`break-words ${texto2}`}>{onde.apoio}</p>}
      </div>
      <div>
        <h3 className="font-display text-base font-bold">O que ele ainda pode</h3>
        <p className="mt-1 break-words">{oQueAindaPode(r)}</p>
      </div>
      <div>
        <h3 className="font-display text-base font-bold">Pedidos não buscados</h3>
        {r.historico.length ? (
          <ul className="mt-1 divide-y divide-border">
            {r.historico.map((h) => (
              <li key={h.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 py-2">
                <span className="font-mono font-semibold">{diaDaRetirada(h.em, hoje)}</span>
                <span className="min-w-0 flex-1 basis-48 break-words">
                  {h.numero ? `#${h.numero} · ` : ''}
                  {emReais(h.total)}
                  {h.porNome ? ` · cancelado por ${h.porNome}` : ''}
                </span>
                {!h.conta && <span className={`text-xs ${texto2}`}>não conta mais</span>}
              </li>
            ))}
          </ul>
        ) : (
          <p className={`mt-1 ${texto2}`}>Nenhum: o bloqueio foi decidido por uma pessoa.</p>
        )}
      </div>
    </div>
  );
}

function Decidir({ d, aoFechar, aoDecidir }: { d: Decidindo; aoFechar: () => void; aoDecidir: () => void }) {
  const liberar = d.situacao === 'liberado';
  const [telefone, setTelefone] = useState('');
  const [motivo, setMotivo] = useState('');
  const [erro, setErro] = useState('');
  const [enviando, setEnviando] = useState(false);
  const quem = d.linha ? quemE(d.linha) : null;
  const digitos = telefone.replace(/\D/g, '');

  async function confirmar() {
    if (enviando) return;
    if (!d.linha && digitos.length < 10) return setErro('Informe o telefone com DDD.');
    if (motivo.trim().length < 3) return setErro('Escreva o motivo.');
    setErro('');
    setEnviando(true);
    try {
      await api.decidirRetirada({
        telefone: d.linha?.telefone ?? digitos,
        ...(d.linha?.unidadeId ? { unidadeId: d.linha.unidadeId } : {}),
        situacao: d.situacao,
        motivo: motivo.trim(),
      });
      toast.success(liberar ? 'Cliente liberado para retirar.' : 'Cliente bloqueado para retirada.');
      aoDecidir();
    } catch (e) {
      setErro(handleApiError(e, 'Não foi possível salvar.'));
      setEnviando(false);
    }
  }

  return (
    <Dialogo
      titulo={liberar ? `Liberar ${quem} para retirar` : quem ? `Bloquear ${quem} para retirada` : 'Bloquear um telefone para retirada'}
      fecharNoFundo={false}
      aoFechar={aoFechar}
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar} disabled={enviando}>
            Voltar
          </Button>
          <Button type="button" variant={liberar ? 'default' : 'destructive'} onClick={() => void confirmar()} disabled={enviando}>
            {liberar ? 'Liberar' : 'Bloquear'}
          </Button>
        </>
      }
    >
      <div className="space-y-3 text-sm">
        <p>
          {liberar
            ? 'Volta a pedir para retirar pagando na loja, e a contagem recomeça do zero. Os pedidos antigos continuam no histórico.'
            : `Vale ${d.linha?.unidadeNome ? `na ${d.linha.unidadeNome}` : 'na loja em uso'}, no cardápio online e no WhatsApp, até alguém liberar. A entrega continua como sempre.`}
        </p>
        {!d.linha && (
          <div className="space-y-1">
            <Label htmlFor="retirada-bloquear-telefone">Telefone do cliente, com DDD</Label>
            <Input id="retirada-bloquear-telefone" value={telefone} onChange={(e) => setTelefone(e.target.value)} inputMode="tel" autoComplete="off" maxLength={20} />
          </div>
        )}
        <div className="space-y-1">
          <Label htmlFor="retirada-decidir-motivo">Por quê?</Label>
          <Input
            id="retirada-decidir-motivo"
            value={motivo}
            onChange={(e) => setMotivo(e.target.value)}
            placeholder={liberar ? 'Ex.: houve um engano, conversei com ele' : 'Ex.: passou o número errado duas vezes'}
            maxLength={200}
          />
        </div>
        {erro && (
          <p role="alert" className="text-destructive">
            {erro}
          </p>
        )}
      </div>
    </Dialogo>
  );
}
