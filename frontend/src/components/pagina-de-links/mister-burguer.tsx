import { Suspense } from 'react';
import localFont from 'next/font/local';
import { situacaoDaLoja, textoDasVagas, type PaginaDeLinks } from '@/lib/pagina-de-links';
import { AtualizaAoVoltar } from './atualiza-ao-voltar';
import { lerCardapioDaLoja, lerVagasDaLoja } from './leitura';
import caixa from './arte/caixa.webp';
import logo from './arte/logo.webp';
import pao from './arte/pao.webp';
import recheio from './arte/recheio.webp';
import css from './pagina.module.css';

// A arte da Mister Burguer: o lanche de verdade se abre e a fatia de queijo é o botão do pedido. A página sai pronta do
// servidor e abre sem esperar a API: só a linha do horário e a das vagas chegam depois, no lugar da frase fixa.
const doLanche = localFont({ src: '../../fonts/paytone-one.woff2', weight: '400', display: 'swap', variable: '--font-lanche' });
const daConversa = localFont({ src: '../../fonts/quicksand-var.woff2', weight: '300 700', display: 'swap', variable: '--font-conversa' });

const EM_OUTRA_ABA = { target: '_blank', rel: 'noopener' } as const;

const HorarioFixo = () => <p className={css.hora}>Entrega e retirada toda noite</p>;

async function Horario({ pagina }: { pagina: PaginaDeLinks }) {
  const lida = await lerCardapioDaLoja(pagina);
  const s = lida.situacao === 'lida' ? situacaoDaLoja(lida.dados) : null;
  return s ? <p className={`${css.hora} ${s.aberta ? css.aberta : ''}`}>{s.texto}</p> : <HorarioFixo />;
}

function FaixaDeVagas({ pagina, texto = 'Veja as vagas abertas e deixe sua ficha' }: { pagina: PaginaDeLinks; texto?: string }) {
  return (
    <a className={`${css.toda} ${css.vagas}`} href={`https://app.dmsregem.com/v/${pagina.vagas}?o=instagram`} {...EM_OUTRA_ABA}>
      <span>
        <b>Trabalhe com a gente</b>
        <small>{texto}</small>
      </span>
      {/* a cartola do mascote */}
      <svg className={css.icone} viewBox="0 0 40 40" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true">
        <path d="M11 27 9.500 8.500C16 6 24 6 30.500 8.500L29 27" />
        <path d="M10.700 21.500c6 2 12.600 2 18.600 0" />
        <path d="M11 25C6 24 3 25.500 3 28c0 4 8 6 17 6s17-2 17-6c0-2.500-3-4-8-3" />
      </svg>
    </a>
  );
}

async function Vagas({ pagina }: { pagina: PaginaDeLinks }) {
  const lida = await lerVagasDaLoja(pagina);
  // A loja desligou a página de vagas: a faixa sai (o link levaria a uma página que não abre).
  if (lida.situacao === 'nao_existe') return null;
  return <FaixaDeVagas pagina={pagina} texto={lida.situacao === 'lida' ? textoDasVagas(lida.dados) : undefined} />;
}

export function PaginaMisterBurguer({ pagina }: { pagina: PaginaDeLinks }) {
  return (
    <main className={`${css.pagina} ${doLanche.variable} ${daConversa.variable}`}>
      <header className={css.topo}>
        <h1 className={css.marca}>
          <img src={logo.src} width={logo.width} height={logo.height} alt="Mister Burguer Steakhouse" />
        </h1>
        <a className={css.lanche} href={`https://app.dmsregem.com/c/${pagina.cardapio}`} {...EM_OUTRA_ABA}>
          <span className={css.pao}>
            <img src={pao.src} width={pao.width} height={pao.height} alt="" />
          </span>
          <span className={css.queijo}>
            <svg viewBox="0 0 340 138" preserveAspectRatio="none" aria-hidden="true">
              <defs>
                <linearGradient id="queijo" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0" stopColor="#ffc736" />
                  <stop offset=".55" stopColor="#ffb71b" />
                  <stop offset="1" stopColor="#ffa800" />
                </linearGradient>
              </defs>
              <path fill="url(#queijo)" d="M10 2 Q170 -3 330 2 Q337 2 337 9 L340 84 Q340 92 331 93 L296 95 Q288 96 283 101 L259 130 Q252 138 245 130 L219 102 Q214 97 206 97 L132 98 Q124 98 118 102 L88 121 Q80 126 73 120 L49 100 Q44 96 37 95 L9 93 Q0 92 0 84 L3 9 Q3 2 10 2Z" />
              <path fill="none" stroke="#ffe08a" strokeWidth="1.8" strokeLinecap="round" opacity=".7" d="M222 100 L246 126 Q252 132 258 125 L280 99 M52 98 L75 116 Q81 120 87 116 L112 101" />
            </svg>
            <span>
              <b>Fazer meu pedido</b>
              <small>Direto da loja, sem preço de aplicativo</small>
            </span>
          </span>
          <img className={css.recheio} src={recheio.src} width={recheio.width} height={recheio.height} alt="" />
        </a>
        <Suspense fallback={<HorarioFixo />}>
          <Horario pagina={pagina} />
        </Suspense>
      </header>

      <div>
        <nav className={css.faixas} aria-label="Links da loja">
          <a className={`${css.toda} ${css.zap}`} href={`https://wa.me/${pagina.whatsapp}?text=${encodeURIComponent('Oi! Vim pelo Instagram.')}`} {...EM_OUTRA_ABA}>
            <svg className={css.onda} viewBox="0 0 390 26" preserveAspectRatio="none" aria-hidden="true">
              <path d="M0 26V14C16 2 32 2 49 14S82 26 98 14 130 2 146 14s33 12 49 0 33-12 49 0 32 12 48 0 33-12 49 0 33 12 49 0v12Z" />
            </svg>
            <span>
              <b>Chamar no WhatsApp</b>
              <small>Peça ou tire sua dúvida</small>
            </span>
            <svg className={css.icone} viewBox="0 0 32 32" fill="currentColor" aria-hidden="true">
              <path d="M16 3A13 13 0 0 0 4.900 22.700L3 29l6.500-1.800A13 13 0 1 0 16 3Zm0 23.600a10.600 10.600 0 0 1-5.500-1.500l-.4-.2-3.700 1 1-3.600-.2-.4A10.600 10.600 0 1 1 16 26.600Zm6-7.900c-.3-.2-1.900-1-2.200-1.100s-.5-.2-.7.200-.9 1.100-1 1.300-.4.200-.7.100a8.700 8.700 0 0 1-4.300-3.800c-.3-.6.300-.5.900-1.700a.6.600 0 0 0 0-.6l-1-2.300c-.3-.6-.5-.6-.7-.6h-.6a1.200 1.200 0 0 0-.9.400 3.600 3.600 0 0 0-1.100 2.700 6.300 6.300 0 0 0 1.300 3.300 14.300 14.300 0 0 0 5.500 4.900c2 .9 2.900 1 3.900.8a3.300 3.300 0 0 0 2.200-1.500 2.700 2.700 0 0 0 .2-1.600c-.1-.100-.3-.2-.8-.5Z" />
            </svg>
          </a>
          <a className={css.ifood} href={pagina.ifood} {...EM_OUTRA_ABA}>
            <span>
              <b>iFood</b>
              <small>Pedir pelo app</small>
            </span>
          </a>
          <a className={css.noventa} href={pagina.noventaENove} {...EM_OUTRA_ABA}>
            <span>
              <b>99Food</b>
              <small>Pedir pelo app</small>
            </span>
          </a>
          <Suspense fallback={<FaixaDeVagas pagina={pagina} />}>
            <Vagas pagina={pagina} />
          </Suspense>
          <a className={css.chegar} href={pagina.mapa} {...EM_OUTRA_ABA}>
            <span>
              <b>Como chegar</b>
              <small>Penha, RJ</small>
            </span>
          </a>
          <a className={css.google} href={pagina.avaliar} {...EM_OUTRA_ABA}>
            <span>
              <b>Avaliar a loja</b>
              <small>Sua nota no Google</small>
            </span>
          </a>
          <a className={`${css.toda} ${css.site}`} href={pagina.site} {...EM_OUTRA_ABA}>
            <span>
              <b>Conhecer nosso site</b>
              <small>{pagina.site.replace('https://', '')}</small>
            </span>
            <svg className={css.icone} viewBox="0 0 40 40" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden="true">
              <circle cx="20" cy="20" r="15" />
              <ellipse cx="20" cy="20" rx="6.5" ry="15" />
              <path d="M5.500 20h29" />
            </svg>
          </a>
        </nav>
        <footer className={css.rodape}>
          <img
            src={caixa.src}
            width={caixa.width}
            height={caixa.height}
            loading="lazy"
            alt="Hambúrguer em cima da caixa da loja, onde se lê: O Mister não promete o crush certo, mas entrega o hambúrguer perfeito! Desde 2010, servindo qualidade."
          />
        </footer>
        <AtualizaAoVoltar />
      </div>
    </main>
  );
}
