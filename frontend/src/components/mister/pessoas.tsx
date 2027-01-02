'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import QRCode from 'qrcode';
import { api, sair } from '@/lib/api';
import { toast } from '@/lib/toast';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { Selo, texto2 } from '@/components/ui/lista';
import { ResponsiveTable, type Column } from '@/components/ui/responsive-table';
import { SkeletonList } from '@/components/ui/skeleton';
import { Dialogo } from '@/components/ui/sobreposto';
import { Input } from '@/components/ui/input';
import { useSenhaSemSalvar } from '@/lib/use-senha-sem-salvar';
import { CelularesDaPessoa, DesligarOCelular, FalhaDosCelulares, useCelularesDoMister } from './celulares';
import { CartaoDoPinDeAprovacao } from './pin-de-aprovacao';
import type { CelularDaPessoa } from '@/lib/app-do-mister';

// MISTER › PESSOAS (protótipo `mockups/regem-mister.html`, aprovado em 13/11/2026; rotas da mig 417).
// Quem fala com o Mister: presidente e gerentes. Cada um liga o PRÓPRIO WhatsApp, pelo celular dele — o código sai aqui
// para quem está logado e a ligação acontece quando a mensagem chega ao número do Mister. O presidente vê todos e pode
// desligar o de outra pessoa; o gerente recebe só a própria linha (o servidor nem manda as outras).
// O que cada gerente pode fica pela hierarquia até existir o perfil de permissões: por isso não há "Editar o que pode".

type Pessoa = {
  colaboradorId: string;
  nome: string;
  nivel: 'presidente' | 'gerente';
  loja: string | null;
  voce: boolean;
  ligado: boolean;
  final: string | null;
  ligadoEm: string | null;
  pausado: boolean;
  pode: Array<'avisos' | 'consulta' | 'autorizacao'>;
  /** Versão 6, M6a: quando e por quê foi desligado (ausente num servidor ainda sem a 468). */
  desligado?: { em: string; motivo: string } | null;
  /** Versão 10, C5 (mig 507): quando a pessoa ligou o PIN falado (null = só digitado). */
  pinFaladoEm?: string | null;
};
type Lista ={ disponivel: boolean; numeroDoMister: string | null; souPresidente: boolean; total: number; pessoas: Pessoa[] };
type Meu = {
  disponivel: boolean;
  ligado: boolean;
  final: string | null;
  ligadoEm: string | null;
  codigo: { codigo: string; mensagem: string; link: string | null; expiraEm: string } | null;
};

const mensagem = (e: unknown, padrao: string) => (e instanceof Error && e.message ? e.message : padrao);
const PODE: Record<Pessoa['pode'][number], string> = { avisos: 'Avisos', consulta: 'Consulta', autorizacao: 'Autorização' };
const diaMes = (ts: string | null) => (ts ? new Date(ts).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }) : '');
const horaMin = (ts: string) => new Date(ts).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

/** "5521900000000" → "+55 21 90000-0000". Número de outro país fica com o "+" e os dígitos. */
function telefoneBonito(digitos: string | null): string {
  const d = String(digitos ?? '').replace(/\D/g, '');
  const m = /^55(\d{2})(\d{4,5})(\d{4})$/.exec(d);
  return m ? `+55 ${m[1]} ${m[2]}-${m[3]}` : d ? `+${d}` : '';
}

const papel = (p: Pessoa) => (p.nivel === 'presidente' ? 'presidente · todas as lojas' : p.loja ? `gerente · ${p.loja}` : 'gerente');

export function PessoasDoMister() {
  const [lista, setLista] = useState<Lista | null>(null);
  const [erro, setErro] = useState('');
  const [ligando, setLigando] = useState(false);
  const [desligando, setDesligando] = useState<Pessoa | null>(null);
  const [perdeu, setPerdeu] = useState<Pessoa | null>(null);
  const [ocupado, setOcupado] = useState(false);
  // O aplicativo do Mister (App F1, mig 674): os celulares só aparecem na empresa que o tem, e a falha desta leitura não derruba a lista.
  const { celulares, erro: erroDosCelulares, ler: lerCelulares } = useCelularesDoMister();
  const [celular, setCelular] = useState<CelularDaPessoa | null>(null);
  const router = useRouter();

  const ler = useCallback(async () => {
    setErro('');
    try {
      setLista((await api.get('/mister/pessoas')) as Lista);
    } catch (e) {
      setLista(null);
      setErro(mensagem(e, 'Não consegui carregar as pessoas agora.'));
    }
  }, []);

  useEffect(() => {
    void ler();
  }, [ler]);

  async function desligar(p: Pessoa) {
    setOcupado(true);
    try {
      await api.del(`/mister/pessoas/${p.colaboradorId}`);
      toast.success('WhatsApp desligado.');
      setDesligando(null);
      void lerCelulares(); // os celulares com o aplicativo caem junto com o WhatsApp
      await ler();
    } catch (e) {
      toast.error(mensagem(e, 'Não deu para desligar agora.'));
    } finally {
      setOcupado(false);
    }
  }

  // Versão 10, C5 (mig 507): desligar o PIN falado — o próprio, ou (só o presidente) o de outra pessoa. Ligar de novo é pela
  // própria pessoa, na conversa, confirmando o PIN pelo link.
  async function desligarPinFalado(p: Pessoa) {
    setOcupado(true);
    try {
      await api.post(`/mister/pessoas/${p.colaboradorId}/pin-falado/desligar`, {});
      toast.success(p.voce ? 'PIN falado desligado. O seu PIN segue pelo link, digitado.' : `PIN falado de ${p.nome} desligado.`);
      await ler();
    } catch (e) {
      toast.error(mensagem(e, 'Não deu para desligar o PIN falado agora.'));
    } finally {
      setOcupado(false);
    }
  }

  // Versão 6, M6c (mig 473): o corte das sessões. Quem cortou o próprio sai também deste computador (a sessão daqui caiu
  // junto) e entra de novo com a senha.
  async function perdiOCelular(p: Pessoa) {
    setOcupado(true);
    try {
      const r = (await api.post(`/mister/pessoas/${p.colaboradorId}/perdi-o-celular`, {})) as { voce: boolean };
      setPerdeu(null);
      if (r?.voce) {
        toast.success('Pronto: as suas sessões foram encerradas em todos os aparelhos. Entre de novo com a sua senha.');
        await sair();
        router.replace('/entrar');
        return;
      }
      toast.success(`Pronto: as sessões de ${p.nome} foram encerradas em todos os aparelhos e o WhatsApp saiu do Mister.`);
      void lerCelulares();
      await ler();
    } catch (e) {
      toast.error(mensagem(e, 'Não deu para encerrar agora. Tente de novo.'));
    } finally {
      setOcupado(false);
    }
  }

  const eu = lista?.pessoas.find((p) => p.voce) ?? null;
  const comOAplicativo = celulares?.ativo === true;
  const colunas: Column<Pessoa>[] = [
    {
      key: 'nome',
      header: 'Pessoa',
      hideOnCard: true,
      className: 'w-[30%]',
      render: (p) => (
        <div className="min-w-0">
          <p className="break-words font-semibold">
            {p.nome}
            {p.voce && <span className="font-normal"> (você)</span>}
          </p>
          <p className={`text-xs ${texto2}`}>{papel(p)}</p>
        </div>
      ),
    },
    {
      key: 'whatsapp',
      header: 'WhatsApp',
      align: comOAplicativo ? 'left' : undefined,
      render: (p) => (
        <>
        {!p.ligado ? (
          <div>
            {/* Versão 6, M6a (mig 468): quem foi desligado mostra quando e por quê (60 dias sem conversa, o presidente, a DMS…). */}
            {p.desligado ? (
              <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
                <Selo tom="neutro">desligado</Selo>
                <span>
                  em {diaMes(p.desligado.em)} · {p.desligado.motivo}
                </span>
              </span>
            ) : (
              <Selo tom="neutro">não ligado</Selo>
            )}
            {!p.voce && <p className={`mt-1 text-xs ${texto2}`}>Só a própria pessoa liga, entrando com o usuário dela.</p>}
          </div>
        ) : (
          <div>
            <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
              <Selo tom={p.pausado ? 'aviso' : 'ok'}>{p.pausado ? 'avisos parados' : 'ligado'}</Selo>
              <span>
                final <span className="font-mono">{p.final}</span>
                {p.ligadoEm && <> · desde {diaMes(p.ligadoEm)}</>}
              </span>
            </span>
            {p.pausado && <p className={`mt-1 text-xs ${texto2}`}>Respondeu PARAR AVISOS. Para voltar, responde VOLTAR AVISOS.</p>}
            {/* Versão 10, C5: o PIN falado — o presidente vê e desliga; a pessoa liga pela conversa, confirmando o PIN pelo link. */}
            {p.pinFaladoEm && (
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <Selo tom="ok">PIN falado ligado em {diaMes(p.pinFaladoEm)}</Selo>
                {(lista?.souPresidente || p.voce) && (
                  <Button type="button" size="sm" variant="outline" onClick={() => void desligarPinFalado(p)} disabled={ocupado}>
                    Desligar o PIN falado
                  </Button>
                )}
              </div>
            )}
          </div>
        )}
        {comOAplicativo && p.ligado && <CelularesDaPessoa lista={celulares.celulares.filter((c) => c.colaboradorId === p.colaboradorId)} aoDesligar={setCelular} />}
        </>
      ),
    },
    {
      key: 'pode',
      header: 'O que pode',
      // Na coluna apertada, um por linha; nunca a palavra no meio.
      render: (p) => (
        <span className="inline-flex flex-wrap gap-x-1">
          {p.pode.map((x, i) => (
            <span key={x} className="whitespace-nowrap">
              {PODE[x] + (i < p.pode.length - 1 ? ' ·' : '')}
            </span>
          ))}
        </span>
      ),
    },
  ];
  const donoDoCelular = celular && lista?.pessoas.find((p) => p.colaboradorId === celular.colaboradorId);

  return (
    <div className="space-y-4">
      <Card className="p-5">
        <h2 className="font-display text-base font-bold">Quem fala com o Mister</h2>
        <p className={`mt-1 max-w-3xl text-sm ${texto2}`}>
          {lista && !lista.souPresidente
            ? 'Ligue o seu WhatsApp pelo seu celular: é por ele que o Mister sabe que é você. Você fala da sua loja.'
            : 'Presidente e gerentes. Cada um liga o próprio WhatsApp, pelo celular dele: ninguém liga o número de outra pessoa. Gerente só fala da loja dele.'}
        </p>

        {erro && (
          <EmptyState
            className="mt-4"
            icon="⚠️"
            title="Não consegui carregar as pessoas agora."
            description={erro}
            action={
              <Button type="button" variant="outline" onClick={() => void ler()}>
                Tentar de novo
              </Button>
            }
          />
        )}
        {!erro && !lista && <SkeletonList rows={2} className="mt-4" />}

        {lista && (
          <>
            {lista.disponivel && lista.numeroDoMister ? (
              <p className="mt-4 rounded-lg border border-info/30 bg-info/10 px-3 py-2 text-sm" role="note">
                O número do Mister é <strong className="whitespace-nowrap font-mono">{telefoneBonito(lista.numeroDoMister)}</strong>. Salve nos seus contatos como &quot;Mister&quot;.
              </p>
            ) : (
              <p className="mt-4 rounded-lg border border-warn/40 bg-warn/10 px-3 py-2 text-sm" role="status">
                O Mister ainda não está disponível pelo WhatsApp: a Regem está preparando o número. Até lá não dá para ligar.
              </p>
            )}

            {erroDosCelulares && <FalhaDosCelulares erro={erroDosCelulares} aoTentar={() => void lerCelulares()} />}
            {lista.pessoas.length === 0 ? (
              <EmptyState className="mt-4" icon="👥" title="Nenhum gerente ou presidente com acesso nesta empresa." />
            ) : (
              <div className="mt-4">
                <ResponsiveTable
                  caption="Pessoas que podem falar com o Mister, a situação do WhatsApp de cada uma e o que cada uma pode"
                  columns={colunas}
                  rows={lista.pessoas}
                  rowKey={(p) => p.colaboradorId}
                  cardTitle={(p) => (
                    <span>
                      <span className="break-words font-semibold">
                        {p.nome}
                        {p.voce && <span className="font-normal"> (você)</span>}
                      </span>
                      <span className={`block text-xs font-normal ${texto2}`}>{papel(p)}</span>
                    </span>
                  )}
                  actions={(p) =>
                    p.voce || lista.souPresidente ? (
                      <div className="flex flex-wrap gap-2">
                        {p.voce && !p.ligado ? (
                          <Button type="button" onClick={() => setLigando(true)} disabled={!lista.disponivel}>
                            Ligar o meu WhatsApp
                          </Button>
                        ) : p.ligado ? (
                          <Button type="button" variant="outline" onClick={() => setDesligando(p)}>
                            Desligar
                          </Button>
                        ) : null}
                        {/* Versão 6, M6c (mig 473): cada um no próprio; o presidente, em qualquer pessoa. */}
                        <Button type="button" variant="destructive" onClick={() => setPerdeu(p)}>
                          Perdi o celular
                        </Button>
                      </div>
                    ) : null
                  }
                />
                {lista.total > lista.pessoas.length && (
                  <p className={`mt-2 text-xs ${texto2}`} role="status">
                    Mostrando {lista.pessoas.length} de {lista.total} pessoas.
                  </p>
                )}
              </div>
            )}
          </>
        )}
      </Card>
      <CartaoDoPinDeAprovacao />
      <p className={`max-w-3xl text-xs ${texto2}`}>
        Sempre vale: o Mister só reconhece o número ligado, de quem ainda é gerente ou presidente · quem sai da empresa deixa de ser reconhecido na hora · um número liga uma pessoa só · PARAR
        AVISOS no WhatsApp para os avisos, VOLTAR AVISOS religa.
      </p>
      <p className={`max-w-3xl text-xs ${texto2}`}>
        &quot;Perdi o celular&quot; desliga o WhatsApp do Mister e encerra todas as sessões do Regem da pessoa, em todos os aparelhos. Cada um pode no próprio; o presidente, em qualquer um.
      </p>

      {perdeu && (
        <Dialogo
          titulo="Perdi o celular"
          aoFechar={() => setPerdeu(null)}
          alerta
          fecharNoFundo={false}
          rodape={
            <>
              <Button type="button" variant="outline" onClick={() => setPerdeu(null)} disabled={ocupado}>
                Cancelar
              </Button>
              <Button type="button" variant="destructive" onClick={() => void perdiOCelular(perdeu)} disabled={ocupado}>
                {ocupado ? 'Desligando…' : 'Desligar tudo'}
              </Button>
            </>
          }
        >
          <p className="text-sm">
            Para <strong>{perdeu.voce ? 'você' : perdeu.nome}</strong>, isto faz agora:
          </p>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">
            <li>desliga o WhatsApp {perdeu.voce ? 'seu' : 'dela'} do Mister (os avisos param);</li>
            <li>encerra todas as sessões do Regem {perdeu.voce ? 'suas' : 'dela'}, em todos os aparelhos{perdeu.voce ? ', inclusive neste computador' : ''};</li>
            <li>avisa os presidentes e fica na auditoria.</li>
          </ul>
          <p className={`mt-3 text-xs ${texto2}`}>Para voltar: entrar no Regem com a senha e ligar o WhatsApp de novo pelo código.</p>
        </Dialogo>
      )}

      {ligando && (
        <DialogoDeLigar
          desdeAntes={eu?.ligadoEm ?? null}
          aoFechar={() => {
            setLigando(false);
            void ler();
          }}
          aoLigar={() => void ler()}
        />
      )}

      {celular && (
        <DesligarOCelular
          key={celular.id}
          celular={celular}
          dona={donoDoCelular?.nome ?? 'outra pessoa'}
          voce={!!donoDoCelular?.voce}
          aoFechar={() => setCelular(null)}
          aoDesligar={() => {
            setCelular(null);
            void lerCelulares();
          }}
        />
      )}

      {desligando && (
        <Dialogo
          titulo={desligando.voce ? 'Desligar o meu WhatsApp' : `Desligar o WhatsApp de ${desligando.nome}`}
          aoFechar={() => setDesligando(null)}
          alerta
          fecharNoFundo={false}
          rodape={
            <>
              <Button type="button" variant="outline" onClick={() => setDesligando(null)} disabled={ocupado}>
                Cancelar
              </Button>
              <Button type="button" variant="destructive" onClick={() => void desligar(desligando)} disabled={ocupado}>
                {ocupado ? 'Desligando…' : 'Desligar'}
              </Button>
            </>
          }
        >
          <p className="text-sm">
            {desligando.voce
              ? 'O Mister deixa de reconhecer o seu WhatsApp na hora. Para voltar, ligue de novo pelo seu celular.'
              : 'O Mister deixa de reconhecer o WhatsApp desta pessoa na hora. Para voltar, a própria pessoa liga de novo, pelo celular dela.'}
            {celulares?.ativo && ' O aplicativo do Mister sai junto.'}
          </p>
        </Dialogo>
      )}
    </div>
  );
}

/**
 * O código para ligar o próprio WhatsApp ao Mister: o QR e o link abrem o WhatsApp do celular com "MISTER 123456"
 * pronto para o número do Mister. A tela espera a mensagem (lê a própria situação a cada 3 s, só enquanto o diálogo
 * está aberto e o código vale) até aparecer ligado com outro "desde" — o relógio é o do servidor.
 */
function DialogoDeLigar({ desdeAntes, aoFechar, aoLigar }: { desdeAntes: string | null; aoFechar: () => void; aoLigar: () => void }) {
  const [codigo, setCodigo] = useState<NonNullable<Meu['codigo']> | null>(null);
  const [qr, setQr] = useState('');
  const [erro, setErro] = useState('');
  const [venceu, setVenceu] = useState(false);
  const [ligado, setLigado] = useState<string | null>(null); // o final do número que ligou
  // Rodada 7, MIS-A-06 (ERR-651): o código pede a senha de quem está logado (o PC da loja é compartilhado). A senha não fica
  // guardada pelo navegador (campo da senha de autorização, V54) e sai da tela assim que o código é gerado.
  const [senha, setSenha] = useState('');
  const [pedindoSenha, setPedindoSenha] = useState(true);
  const [gerando, setGerando] = useState(false);
  const campoSenha = useSenhaSemSalvar();
  // O aviso de "ligou" por referência: a espera não recomeça a cada desenho de quem abriu o diálogo.
  const aoLigarAgora = useRef(aoLigar);
  aoLigarAgora.current = aoLigar;

  const gerar = useCallback(async () => {
    if (!senha || gerando) return;
    setErro('');
    setVenceu(false);
    setCodigo(null);
    setQr('');
    setGerando(true);
    try {
      const r = (await api.post('/mister/whatsapp/codigo', { senha })) as Meu;
      if (!r.codigo) throw new Error('Não deu para gerar o código agora. Tente de novo.');
      setSenha('');
      setPedindoSenha(false);
      setCodigo(r.codigo);
      if (r.codigo.link)
        QRCode.toDataURL(r.codigo.link, { width: 220, margin: 1 })
          .then(setQr)
          .catch(() => setQr(''));
    } catch (e) {
      setErro(mensagem(e, 'Não deu para gerar o código agora. Tente de novo.'));
    } finally {
      setGerando(false);
    }
  }, [senha, gerando]);

  /** Outro código pede a senha de novo. */
  const pedirDeNovo = () => {
    setErro('');
    setVenceu(false);
    setCodigo(null);
    setQr('');
    setSenha('');
    setPedindoSenha(true);
  };

  useEffect(() => {
    if (!codigo || venceu || ligado) return;
    let vivo = true;
    const t = setInterval(() => {
      if (Date.now() > new Date(codigo.expiraEm).getTime()) {
        setVenceu(true);
        return;
      }
      (api.get('/mister/whatsapp') as Promise<Meu>)
        .then((m) => {
          if (vivo && m.ligado && m.ligadoEm !== desdeAntes) {
            setLigado(m.final ?? '');
            aoLigarAgora.current();
          }
        })
        .catch(() => undefined); // sem rede agora: tenta na próxima
    }, 3000);
    return () => {
      vivo = false;
      clearInterval(t);
    };
  }, [codigo, venceu, ligado, desdeAntes]);

  return (
    <Dialogo
      titulo="Ligar o meu WhatsApp ao Mister"
      fecharNoFundo={false}
      aoFechar={aoFechar}
      rodape={
        <Button type="button" variant="outline" onClick={aoFechar}>
          Fechar
        </Button>
      }
    >
      <div className="space-y-3 text-sm">
        <p>
          Faça no <strong>seu</strong> celular: o número que mandar a mensagem fica ligado a você.
        </p>
        {ligado !== null ? (
          <p className="rounded-lg border border-ok/40 bg-ok/10 px-3 py-2" role="status">
            <strong>Ligado.</strong> {ligado && <>Final <span className="font-mono">{ligado}</span>. </>}O Mister já respondeu no seu WhatsApp.
          </p>
        ) : pedindoSenha ? (
          <form
            className="space-y-2"
            onSubmit={(e) => {
              e.preventDefault();
              void gerar();
            }}
          >
            <label htmlFor="mister-codigo-senha" className="block font-semibold">
              Confirme a sua senha do Regem
            </label>
            <p className={`text-xs ${texto2}`}>A mesma de entrar no Regem. O código liga um celular à sua conta, e o computador da loja pode estar aberto para outra pessoa.</p>
            <div className="flex flex-wrap items-center gap-2">
              <Input
                id="mister-codigo-senha"
                {...campoSenha}
                className="min-w-0 flex-1 basis-48"
                value={senha}
                onChange={(e) => setSenha(e.target.value)}
                aria-invalid={erro ? true : undefined}
                aria-describedby={erro ? 'mister-codigo-erro' : undefined}
                data-foco-inicial
              />
              <Button type="submit" disabled={!senha || gerando}>
                {gerando ? 'Gerando…' : 'Gerar o código'}
              </Button>
            </div>
            {erro && (
              <p id="mister-codigo-erro" className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2" role="alert">
                {erro}
              </p>
            )}
          </form>
        ) : erro ? (
          <div className="flex flex-wrap items-center gap-3 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2" role="alert">
            <span className="min-w-0 flex-1">{erro}</span>
            <Button type="button" variant="outline" onClick={pedirDeNovo}>
              Tentar de novo
            </Button>
          </div>
        ) : !codigo ? (
          <p className={texto2} role="status">
            Gerando o código…
          </p>
        ) : venceu ? (
          <div className="flex flex-wrap items-center gap-3 rounded-lg border border-warn/40 bg-warn/10 px-3 py-2" role="status">
            <span className="min-w-0 flex-1">O código venceu. Gere outro para ligar (a senha é pedida de novo).</span>
            <Button type="button" onClick={pedirDeNovo}>
              Gerar outro código
            </Button>
          </div>
        ) : (
          <>
            <ol className="list-decimal space-y-1.5 pl-5">
              <li>
                Aponte a câmera do celular para o código abaixo.
                {codigo.link && (
                  <>
                    {' '}
                    Ou, no celular,{' '}
                    <a href={codigo.link} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-10 items-center font-semibold underline">
                      abra o WhatsApp por este link
                    </a>
                    .
                  </>
                )}
              </li>
              <li>
                O WhatsApp abre com a mensagem <strong className="whitespace-nowrap font-mono">{codigo.mensagem}</strong> para o número do Mister. Toque em enviar.
              </li>
              <li>Pronto: o Mister responde no seu WhatsApp e esta tela mostra &quot;Ligado&quot;.</li>
            </ol>
            <div className="flex flex-wrap items-center gap-4">
              {qr && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={qr} alt="Código para abrir o WhatsApp com a mensagem pronta" width={176} height={176} className="rounded-lg border border-border bg-white p-1" />
              )}
              <div className="min-w-[12rem] flex-1">
                <p className="whitespace-nowrap font-mono text-xl font-bold">{codigo.mensagem}</p>
                <p className={`mt-2 text-xs ${texto2}`} role="status">
                  Esperando a sua mensagem · o código vale até {horaMin(codigo.expiraEm)} e uma vez só. Um número liga uma pessoa só.
                </p>
              </div>
            </div>
          </>
        )}
      </div>
    </Dialogo>
  );
}
