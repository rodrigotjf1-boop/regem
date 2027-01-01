'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { api, getCategoria, getToken } from '@/lib/api';
import { Shell } from '@/components/app-shell/shell';
import { buttonVariants } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Partes } from '@/components/ui/partes';
import { SkeletonList } from '@/components/ui/skeleton';
import { AjustesDosAplicativosNoMister } from '@/components/aplicativos/ajustes-dos-aplicativos';
import { AjustesDasAvaliacoesNoMister } from '@/components/delivery/avaliacoes/ajustes-das-avaliacoes';
import { AjustesDoLucroNoMister } from '@/components/lucro/ajustes-do-lucro';
import { NO_SERVIDOR_DA_LOJA } from '@/components/ui/so-pela-nuvem';
import { AprendiDoMister } from '@/components/mister/aprendi';
import { AjustesDasAutorizacoes } from '@/components/mister/autorizacoes/ajustes-das-autorizacoes';
import { AutorizacoesDoMister } from '@/components/mister/autorizacoes/secao';
import { AvisosDoMister } from '@/components/mister/avisos';
import { DocumentosDoMister } from '@/components/mister/documentos';
import { HistoricoDosAvisos } from '@/components/mister/historico';
import { IaEUso } from '@/components/mister/ia-e-uso';
import { JeitoDoMister } from '@/components/mister/jeito';
import { MemoriaDoMister } from '@/components/mister/memoria';
import { ModelosDeCompra } from '@/components/mister/modelos';
import { ParaVoce } from '@/components/mister/para-voce';
import { OQueEleAprendeu } from '@/components/mister/perfil';
import { PessoasDoMister } from '@/components/mister/pessoas';
import { RegrasDoMister } from '@/components/mister/regras';
import { ResumoDoMister } from '@/components/mister/resumo';

// MISTER — o administrador virtual da loja (protótipo `mockups/regem-mister.html`, aprovado em 13/11/2026).
// Partes no ar: "Resumo" (a entrada do presidente: as três etapas para o Mister funcionar, o que ele faz e os últimos
// avisos), "Pessoas" (cada gestor liga o próprio WhatsApp ao Mister), "IA e uso" (a chave de IA da empresa e o
// medidor) e "Avisos e relatórios" (para onde vai cada aviso — versão 2 do protótipo, aprovada em 14/11/2026).
// Quem entra: o PRESIDENTE vê todas as partes; o GERENTE, "Para você", "Pessoas" (a própria linha), "Regras" e "Jeito e memória".
// Só na nuvem e só com o módulo ligado (ele nasce desligado, em Visão C&O › Módulos do produto).
// O servidor é quem barra de verdade (rotas `mister/*`: gerente e presidente; `ia/*`: só o presidente); aqui a tela só explica.

// "Documentos" (M3a parte 3, versão 3 do protótipo aprovada em 17/11/2026): os boletos que chegaram por foto. Só o presidente.
// "Jeito e memória" (versão 4, `mockups/regem-mister-jeito-memoria.html`, aprovado em 18/11/2026): o perfil e o jeito da
// empresa (M4a) e "O que o Mister sabe" (M4b, mig 449); os avisos escritos e o "fica de olho" entram na mesma parte, cada
// um na sua fase. Só o presidente.
// "Regras" (versão 6, M6f, `mockups/regem-mister-v6.html`, aprovado em 20/11/2026): as regras de aviso de cada pessoa. O
// presidente vê as de todos; o gerente, as dele — por isso o gerente também tem as partes (Pessoas e Regras).
// "Modelos de compra" (versão 9, O2, `mockups/regem-mister-v9.html`, aprovado em 24/11/2026, mig 503): o que cada fornecedor manda e
// a que insumo vai, e os apelidos da empresa. Só o presidente.
// "O que aprendi" (versão 10, C7, `mockups/regem-mister-v10.html`, aprovado em 25/11/2026, mig 508): as tarefas confirmadas que viraram
// exemplo para a próxima parecida, com "Esquecer". Só o presidente.
// "Para você" (AG2, `mockups/regem-mister-para-voce.html`, aprovado em 20/12/2026, mig 595): o que espera uma resposta de quem está
// logado. É a primeira parte e é nela que o Mister abre, para o presidente e para o gerente (CP-1 e CP-9). Com ela, "Jeito e memória"
// ganhou os blocos "O que ele aprendeu de mim" (CP-8, mig 657) e "Quando ele pode falar", de cada pessoa — o gerente vê ali só esses.
// "Autorizações" (AG12, `mockups/regem-mister-autorizacoes.html`, mig 651): o que o presidente deixou o Mister fazer sem perguntar, com
// limite, data para acabar e um botão de parar. Vizinha de "Para você", dos dois perfis, e só com a chave ligada (`/modulos/meus`).
type Parte = 'para-voce' | 'autorizacoes' | 'resumo' | 'pessoas' | 'regras' | 'ia' | 'avisos' | 'documentos' | 'modelos' | 'aprendi' | 'historico' | 'jeito';
const TITULO: Record<Parte, string> = {
  'para-voce': 'Para você',
  autorizacoes: 'Autorizações',
  resumo: 'Resumo',
  pessoas: 'Pessoas',
  regras: 'Regras',
  ia: 'IA e uso',
  avisos: 'Avisos e relatórios',
  documentos: 'Documentos',
  modelos: 'Modelos de compra',
  aprendi: 'O que aprendi',
  historico: 'Histórico',
  jeito: 'Jeito e memória',
};

/** As partes de cada perfil, na ordem da faixa. A primeira é onde o Mister abre. */
const DO_PRESIDENTE: Parte[] = ['para-voce', 'autorizacoes', 'resumo', 'pessoas', 'regras', 'jeito', 'ia', 'avisos', 'documentos', 'modelos', 'aprendi', 'historico'];
const DO_GERENTE: Parte[] = ['para-voce', 'autorizacoes', 'pessoas', 'regras', 'jeito'];
const partesDe = (cat: string | null): Parte[] => (cat === 'presidente' ? DO_PRESIDENTE : cat === 'gerente' ? DO_GERENTE : []);

function Aviso({ titulo, children }: { titulo: string; children: React.ReactNode }) {
  return (
    <Card className="p-8 text-center">
      <p className="font-display text-lg font-semibold">{titulo}</p>
      <div className="mx-auto mt-1 max-w-xl text-sm text-muted-foreground">{children}</div>
    </Card>
  );
}

export default function MisterPage() {
  const [cat, setCat] = useState<string | null>(null);
  // null = ainda não sei; 'erro' = não deu para ler
  const [ligado, setLigado] = useState<boolean | 'erro' | null>(null);
  // A parte "Autorizações" existe nesta empresa? Sem a marca, a faixa é a de sempre.
  const [comAutorizacoes, setComAutorizacoes] = useState(false);
  // O Mister abre em "Para você" (CP-1).
  const [parte, setParte] = useState<Parte>('para-voce');
  // Quantos esperam por ela, ao lado do nome da parte: o servidor diz a cada leitura; null = ainda não sei.
  const [esperando, setEsperando] = useState<number | null>(null);

  const lerModulo = useCallback(async () => {
    setLigado(null);
    try {
      const m = (await api.get('/modulos/meus')) as Record<string, boolean>;
      setComAutorizacoes(m?.mister_autorizacoes === true);
      setLigado(m?.mister === true);
    } catch {
      setLigado('erro');
    }
  }, []);

  useEffect(() => {
    if (!getToken()) return;
    const c = getCategoria();
    setCat(c);
    // Um link pode abrir direto numa parte (`/mister?parte=ia`), se ela for do perfil.
    const pedida = partesDe(c).find((p) => p === new URLSearchParams(window.location.search).get('parte'));
    if (pedida) setParte(pedida);
    if ((c === 'presidente' || c === 'gerente') && !NO_SERVIDOR_DA_LOJA) void lerModulo();
  }, [lerModulo]);

  const presidente = cat === 'presidente';
  const minhas = partesDe(cat).filter((p) => p !== 'autorizacoes' || comAutorizacoes);
  const aberta: Parte = minhas.includes(parte) ? parte : 'para-voce';

  // O número da faixa quando o Mister abre em outra parte: "Para você" o atualiza a cada leitura dela.
  useEffect(() => {
    if (ligado !== true || aberta === 'para-voce' || esperando !== null) return;
    let vivo = true;
    api
      .get('/mister/para-voce/contagem')
      .then((c: { espera?: number } | null) => vivo && setEsperando(Number(c?.espera) || 0))
      .catch(() => undefined);
    return () => {
      vivo = false;
    };
  }, [ligado, aberta, esperando]);

  let corpo: React.ReactNode;
  if (cat && !presidente && cat !== 'gerente') {
    corpo = <Aviso titulo="Área restrita">O Mister é do presidente e dos gerentes da empresa.</Aviso>;
  } else if (NO_SERVIDOR_DA_LOJA) {
    corpo = <Aviso titulo="O Mister funciona pela nuvem">Abra esta mesma tela no Regem na nuvem. Aqui, no computador do Regem na loja, ela não aparece.</Aviso>;
  } else if (ligado === null) {
    corpo = <SkeletonList rows={2} />;
  } else if (ligado === 'erro') {
    corpo = (
      <Aviso titulo="Não consegui abrir o Mister agora">
        <button type="button" className="inline-flex min-h-11 items-center font-semibold underline" onClick={() => void lerModulo()}>
          Tentar de novo
        </button>
      </Aviso>
    );
  } else if (!ligado) {
    corpo = presidente ? (
      <Aviso titulo="O módulo Mister está desligado">
        <p>Ligue em Visão C&amp;O › Módulos do produto.</p>
        <Link href="/diretoria" className={`${buttonVariants({ variant: 'default' })} mt-4`}>
          Abrir Visão C&amp;O
        </Link>
      </Aviso>
    ) : (
      <Aviso titulo="O módulo Mister está desligado">O presidente da empresa liga o Mister em Visão C&amp;O.</Aviso>
    );
  } else {
    corpo = (
      <div className="space-y-5">
        {/* "Para você" e "Autorizações" têm o seu próprio texto de abertura. */}
        {aberta !== 'para-voce' && aberta !== 'autorizacoes' && (
          <p className="max-w-3xl text-sm text-muted-foreground">
            {presidente
              ? 'O administrador virtual da sua loja. Aqui cada gestor liga o próprio WhatsApp ao Mister, e você cuida da chave de IA da empresa. Com o WhatsApp ligado, é só perguntar a ele sobre a loja: as vendas, os pedidos, o estoque. Em "Avisos e relatórios" você escolhe para onde vai cada aviso.'
              : 'O administrador virtual da loja. Ligue o seu WhatsApp ao Mister em "Pessoas" e pergunte a ele sobre a loja: as vendas, os pedidos, o estoque. O que depende de você aparece em "Para você".'}
          </p>
        )}
        <Partes rotulo="Partes do Mister" partes={minhas.map((p) => ({ key: p, label: TITULO[p], conta: p === 'para-voce' ? esperando : null }))} ativa={aberta} aoEscolher={setParte} />
        {aberta === 'para-voce' ? (
          <ParaVoce presidente={presidente} aoContar={setEsperando} aoIrParaPessoas={() => setParte('pessoas')} />
        ) : aberta === 'autorizacoes' ? (
          <AutorizacoesDoMister />
        ) : aberta === 'resumo' ? (
          <ResumoDoMister aoAbrir={setParte} />
        ) : aberta === 'regras' ? (
          <RegrasDoMister />
        ) : aberta === 'ia' ? (
          <IaEUso />
        ) : aberta === 'avisos' ? (
          <div className="space-y-8">
            <AvisosDoMister />
            <AjustesDoLucroNoMister />
            <AjustesDosAplicativosNoMister />
            <AjustesDasAvaliacoesNoMister />
            {comAutorizacoes && <AjustesDasAutorizacoes />}
          </div>
        ) : aberta === 'documentos' ? (
          <DocumentosDoMister />
        ) : aberta === 'modelos' ? (
          <ModelosDeCompra />
        ) : aberta === 'aprendi' ? (
          <AprendiDoMister />
        ) : aberta === 'historico' ? (
          <HistoricoDosAvisos />
        ) : aberta === 'jeito' ? (
          <div className="space-y-8">
            {presidente && <JeitoDoMister />}
            {presidente && <MemoriaDoMister />}
            <OQueEleAprendeu />
          </div>
        ) : (
          <PessoasDoMister />
        )}
      </div>
    );
  }

  return (
    <Shell eyebrow="Mister" title={TITULO[aberta]}>
      {corpo}
    </Shell>
  );
}
