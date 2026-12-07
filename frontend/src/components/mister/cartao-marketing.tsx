'use client';

import Link from 'next/link';
import { Button, buttonVariants } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { SkeletonList } from '@/components/ui/skeleton';
import { Selo, texto2, type Tom } from '@/components/ui/lista';

// MISTER › RESUMO — o cartão "Marketing (Liame)" (PC11c, protótipo `mockups/regem-mister-marketing.html`, P49, aprovado em
// 28/11/2026, parte "Mister na loja"). Lê `GET /marketing/liame/cartao`: o servidor decide a situação (recebendo, velho,
// esperando o primeiro, sem a permissão, sem o Liame), as datas de cada resumo ("hoje, 07:00", "há 5 dias") e os números do
// Liame — os pedidos pelos posts (bloco C) só vêm para o presidente que vê valores, e o gerente sem o ajuste recebe só a
// situação (D-PC-43, cortado no servidor). A tela não refaz conta nem inventa número: o que não veio não aparece.

export type SituacaoDoCartao = 'recebendo' | 'velho' | 'esperando_primeiro' | 'sem_permissao' | 'sem_liame' | 'gerente_nao_liberado';
type DataDoCartao = { em: string; quando: string; ha: string };
export type CartaoDoMarketing = {
  situacao: SituacaoDoCartao;
  ligadoNaInstalacao: boolean;
  gerenteVe: boolean;
  comDinheiro: boolean;
  lojas: { loja: string; situacao: SituacaoDoCartao }[];
  liberadoEm: DataDoCartao | null;
  ultimoDoDia: DataDoCartao | null;
  ultimoDaSemana: DataDoCartao | null;
  semNadaDesde: DataDoCartao | null;
  periodo: string | null;
  numeros: {
    posts: { publicados: number; planejados: number } | null;
    alcanceMedioReels: number | null;
    alcanceMedioFoto: number | null;
    alcanceSomado: number | null;
    pedidos: number | null;
  } | null;
  avisosAbertos: number | null;
  abrir: { rotulo: string; url: string }[];
};
/** A leitura do cartão: `null` = carregando; `erro` = não li. */
export type LeituraDoCartao = { dado: CartaoDoMarketing | null; erro: boolean } | null;

const SELO: Record<SituacaoDoCartao, { rotulo: string; tom: Tom }> = {
  recebendo: { rotulo: 'recebendo', tom: 'ok' },
  velho: { rotulo: 'sem resumo novo', tom: 'aviso' },
  esperando_primeiro: { rotulo: 'esperando o primeiro resumo', tom: 'info' },
  sem_permissao: { rotulo: 'não liberado', tom: 'neutro' },
  sem_liame: { rotulo: 'Liame não conectado', tom: 'neutro' },
  gerente_nao_liberado: { rotulo: 'não liberado para o gerente', tom: 'neutro' },
};

/**
 * A resposta do servidor conferida antes de desenhar: sem uma situação conhecida é "não li" (o erro com "Tentar de novo"),
 * nunca um cartão montado com o que faltou (V37). As listas e os números que não vieram ficam vazios/nulos.
 */
export function cartaoDaResposta(r: unknown): CartaoDoMarketing {
  const c = (r ?? {}) as Partial<CartaoDoMarketing>;
  if (typeof c.situacao !== 'string' || !(c.situacao in SELO)) throw new Error('resposta do cartão do marketing sem a situação');
  const n = c.numeros && typeof c.numeros === 'object' ? c.numeros : null;
  const numero = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  return {
    situacao: c.situacao,
    ligadoNaInstalacao: c.ligadoNaInstalacao === true,
    gerenteVe: c.gerenteVe === true,
    comDinheiro: c.comDinheiro === true,
    lojas: Array.isArray(c.lojas) ? c.lojas.filter((l) => l && typeof l.loja === 'string' && l.situacao in SELO) : [],
    liberadoEm: c.liberadoEm ?? null,
    ultimoDoDia: c.ultimoDoDia ?? null,
    ultimoDaSemana: c.ultimoDaSemana ?? null,
    semNadaDesde: c.semNadaDesde ?? null,
    periodo: typeof c.periodo === 'string' ? c.periodo : null,
    numeros: n
      ? {
          posts: n.posts && numero(n.posts.publicados) !== null && numero(n.posts.planejados) !== null ? n.posts : null,
          alcanceMedioReels: numero(n.alcanceMedioReels),
          alcanceMedioFoto: numero(n.alcanceMedioFoto),
          alcanceSomado: numero(n.alcanceSomado),
          pedidos: numero(n.pedidos),
        }
      : null,
    avisosAbertos: numero(c.avisosAbertos),
    abrir: Array.isArray(c.abrir) ? c.abrir.filter((l) => l && typeof l.url === 'string' && /^https?:\/\//.test(l.url)) : [],
  };
}

/** A linha "Marketing do Liame" de "O que o Mister faz por esta empresa", pela mesma leitura do cartão. */
export function estadoDoMarketing(l: LeituraDoCartao): { rotulo: string; tom: Tom } {
  const c = l?.dado;
  if (!c) return { rotulo: 'desligado', tom: 'neutro' };
  if (!c.ligadoNaInstalacao) return { rotulo: 'em breve', tom: 'neutro' };
  if (c.situacao === 'recebendo' || c.situacao === 'velho') return { rotulo: 'ligado', tom: 'ok' };
  if (c.situacao === 'esperando_primeiro') return { rotulo: 'esperando', tom: 'info' };
  return { rotulo: 'desligado', tom: 'neutro' };
}

const num = (n: number) => n.toLocaleString('pt-BR');

function Kpi({ valor, texto }: { valor: string; texto: string }) {
  return (
    <div className="min-w-0 rounded-lg border border-border p-3">
      <b className="block font-mono text-xl">{valor}</b>
      <span className={`block text-sm ${texto2}`}>{texto}</span>
    </div>
  );
}

function AbrirNoLiame({ abrir, rotulo = 'Abrir no Liame' }: { abrir: CartaoDoMarketing['abrir']; rotulo?: string }) {
  const l = abrir[0];
  if (!l) return null;
  return (
    <a href={l.url} target="_blank" rel="noopener noreferrer" className={buttonVariants({ variant: 'outline' })} data-abrir-no-liame>
      {rotulo}
    </a>
  );
}

const VerConectados = () => (
  <Link href="/integracoes" className={buttonVariants({ variant: 'outline' })} data-ver-conectados>
    Ver em Aplicativos conectados
  </Link>
);

export function CartaoDoMarketingDoMister({ leitura, aoTentar, aoVerAvisos }: { leitura: LeituraDoCartao; aoTentar: () => void; aoVerAvisos: () => void }) {
  const c = leitura?.dado ?? null;
  const selo = c ? SELO[c.situacao] : null;
  return (
    <Card className="p-4" aria-labelledby="mister-marketing" data-cartao-do-marketing={c?.situacao ?? (leitura?.erro ? 'erro' : 'carregando')}>
      <div className="mb-1.5 flex flex-wrap items-center gap-2">
        <h2 id="mister-marketing" className="font-display text-lg font-semibold">
          Marketing (Liame)
        </h2>
        {selo && (
          <Selo tom={selo.tom} quebrar>
            {c?.situacao === 'velho' && c.semNadaDesde ? `sem resumo novo ${c.semNadaDesde.ha}` : selo.rotulo}
          </Selo>
        )}
      </div>

      {!leitura ? (
        <div role="status" aria-busy="true">
          <span className="sr-only">Carregando o marketing…</span>
          <SkeletonList rows={3} />
        </div>
      ) : leitura.erro || !c ? (
        <div role="alert" className="rounded-lg border border-dashed border-border p-5 text-center text-sm">
          <span aria-hidden className="mb-1 block text-2xl">
            ⚠️
          </span>
          Não consegui carregar o marketing agora.
          <span className="mt-2 block">
            <Button type="button" variant="outline" onClick={aoTentar}>
              Tentar de novo
            </Button>
          </span>
        </div>
      ) : (
        <CorpoDoCartao c={c} aoVerAvisos={aoVerAvisos} />
      )}
    </Card>
  );
}

function CorpoDoCartao({ c, aoVerAvisos }: { c: CartaoDoMarketing; aoVerAvisos: () => void }) {
  const desligadoNaInstalacao = !c.ligadoNaInstalacao && (
    <p role="status" className="mt-2 rounded-lg border border-info/40 bg-info/10 px-3 py-2 text-sm" data-marketing-desligado-na-instalacao>
      O marketing do Liame ainda não foi ligado no Regem: o Mister ainda não fala dos posts nem das campanhas, e os avisos de marketing esperam.
    </p>
  );
  const variasLojas = c.lojas.length > 1 && (
    <ul className="mt-3 flex flex-wrap gap-1.5" aria-label="Situação de cada loja" data-lojas-do-marketing>
      {c.lojas.map((l) => (
        <li key={l.loja}>
          <Selo tom={SELO[l.situacao].tom} quebrar>
            {l.loja}: {SELO[l.situacao].rotulo}
          </Selo>
        </li>
      ))}
    </ul>
  );

  if (c.situacao === 'gerente_nao_liberado')
    return <p className={`text-sm ${texto2}`}>O presidente ainda não liberou o marketing para o gerente (Mister › Avisos e relatórios › Marketing).</p>;

  if (c.situacao === 'sem_liame')
    return (
      <>
        <p className="rounded-lg border border-dashed border-border p-5 text-center text-sm text-muted-foreground" data-sem-liame>
          <span aria-hidden className="mb-1 block text-2xl">
            📣
          </span>
          O Liame não está conectado ao Regem. Quando estiver, e com a permissão do resumo liberada, o marketing aparece aqui e no Mister.
        </p>
        {desligadoNaInstalacao}
      </>
    );

  if (c.situacao === 'sem_permissao')
    return (
      <>
        <p className="text-sm">O Liame está ligado ao Regem e lê as vendas, mas não manda o resumo do marketing. Sem ele, o Mister não fala dos posts nem das campanhas.</p>
        <p className={`mt-1 text-sm ${texto2}`}>
          Para liberar: no Liame, Contas conectadas › Regem › &quot;Enviar o resumo ao Mister&quot;. A confirmação é aqui no Regem, com a sua senha.
        </p>
        {variasLojas}
        {desligadoNaInstalacao}
        <div className="mt-3 flex flex-wrap gap-2">
          <VerConectados />
        </div>
      </>
    );

  if (c.situacao === 'esperando_primeiro')
    return (
      <>
        <p className="text-sm">
          {c.liberadoEm ? `Liberado ${c.liberadoEm.quando}. ` : ''}O resumo da semana e a atualização do dia chegam no horário de envio do Liame; o primeiro aparece
          aqui assim que chegar.
        </p>
        <p className={`mt-1 text-sm ${texto2}`}>Até lá, o Mister diz que ainda não tem os números do marketing.</p>
        {variasLojas}
        {desligadoNaInstalacao}
      </>
    );

  // recebendo ou velho: as datas e os números do Liame.
  const n = c.numeros;
  return (
    <>
      {c.situacao === 'velho' && c.semNadaDesde ? (
        <p role="status" className="rounded-lg border border-warn/40 bg-warn/10 px-3 py-2 text-sm" data-marketing-velho>
          <strong>O Liame não manda resumo desde {c.semNadaDesde.quando}.</strong> O Mister responde com os números daquele resumo, sempre dizendo a data. Com 8
          dias sem nada, ele avisa você.
        </p>
      ) : (
        <p className={`text-sm ${texto2}`}>
          O Liame manda o resumo do marketing; o Mister responde sobre os posts e as campanhas e avisa o que pede atenção. Os números são do Liame, com a data de cada
          envio.
        </p>
      )}
      <p className="mt-2 text-sm" data-ultimo-resumo>
        <strong>Último resumo:</strong> {c.ultimoDoDia ? `${c.ultimoDoDia.quando} (a atualização do dia)` : 'a atualização do dia ainda não chegou'}
        {' · '}o da semana: {c.ultimoDaSemana ? c.ultimoDaSemana.quando : 'ainda não chegou'}.
      </p>
      {n && (
        <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4" data-numeros-do-marketing>
          {n.posts && <Kpi valor={`${num(n.posts.publicados)} de ${num(n.posts.planejados)}`} texto="posts do período saíram" />}
          {n.alcanceMedioReels !== null && (
            <Kpi valor={num(n.alcanceMedioReels)} texto={`alcance médio do Reels${n.alcanceMedioFoto !== null ? ` (${num(n.alcanceMedioFoto)} da foto)` : ''}`} />
          )}
          {n.alcanceMedioReels === null && n.alcanceMedioFoto !== null && <Kpi valor={num(n.alcanceMedioFoto)} texto="alcance médio da foto" />}
          {n.alcanceSomado !== null && <Kpi valor={num(n.alcanceSomado)} texto="alcance somado das lojas" />}
          {n.pedidos !== null && <Kpi valor={num(n.pedidos)} texto="pedidos pelo link dos posts" />}
          {c.avisosAbertos !== null && <Kpi valor={num(c.avisosAbertos)} texto={c.avisosAbertos === 1 ? 'aviso de marketing aberto' : 'avisos de marketing abertos'} />}
        </div>
      )}
      {!n && c.avisosAbertos !== null && (
        <p className="mt-2 text-sm">
          {c.avisosAbertos === 1 ? '1 aviso de marketing aberto.' : `${num(c.avisosAbertos)} avisos de marketing abertos.`}
        </p>
      )}
      {c.periodo && <p className={`mt-2 text-xs ${texto2}`}>Os números são do período {c.periodo}, como o Liame mandou.</p>}
      {variasLojas}
      {desligadoNaInstalacao}
      <p className={`mt-2 text-xs ${texto2}`} data-quem-ve>
        {c.gerenteVe
          ? 'Quem vê: você e o gerente de cada loja, sem os valores (Avisos e relatórios › Marketing).'
          : 'Quem vê: você. O gerente não vê (Avisos e relatórios › Marketing).'}
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button type="button" variant="outline" onClick={aoVerAvisos}>
          Ver os avisos de marketing
        </Button>
        <AbrirNoLiame abrir={c.abrir} rotulo={c.situacao === 'velho' ? 'Conferir no Liame' : 'Abrir no Liame'} />
        {c.situacao === 'velho' && <VerConectados />}
      </div>
    </>
  );
}
