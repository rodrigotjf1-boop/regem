'use client';

import { useId, useState } from 'react';
import { Falhou, useLeitura } from '@/components/financeiro/contas/leitura';
import { BOTAO_DO_PE, Faixa, Secao } from '@/components/financeiro/contas/pecas';
import { QuadroDoEnvio } from '@/components/prazos-pessoas/quadro-do-envio';
import { useEnvio } from '@/components/prazos-pessoas/use-envio';
import { Button, buttonVariants } from '@/components/ui/button';
import { texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { Gaveta } from '@/components/ui/sobreposto';
import { ApiError, handleApiError } from '@/lib/api';
import { apiAvaliacoes } from '@/lib/api-avaliacoes';
import { lidaEm, NO_GOOGLE, type GoogleDaLoja, type Leituras, type PerfisDaConta } from '@/lib/avaliacoes';
import { toast } from '@/lib/toast';
import { cn } from '@/lib/utils';

// O GOOGLE DE CADA LOJA: ligar pela página do próprio Google, dizer qual é o perfil da loja, trocar e desligar. Só o presidente faz; os outros
// veem. A conta e o acesso nunca passam por aqui: a tela só sabe o nome do perfil e de quando é a leitura.

const CORPO = 'google-das-lojas';
const NA_LINHA = 'h-auto min-h-10 whitespace-normal';

export function GavetaDoGoogle({
  google,
  hoje,
  pode,
  lojaInicial,
  voltarPara,
  aoFechar,
  aoMudar,
  aoLerDeNovo,
}: {
  google: Leituras['google'];
  hoje: string;
  pode: boolean;
  /** A que voltou do Google e ainda precisa dizer qual é o perfil: vem primeiro. */
  lojaInicial?: string;
  voltarPara: string;
  aoFechar: () => void;
  aoMudar: () => void;
  aoLerDeNovo: () => void;
}) {
  const [desligar, setDesligar] = useState<GoogleDaLoja | null>(null);
  const espera = google.situacao === 'esperando';
  const lojas = [...google.lojas].sort((a, b) => Number(b.lojaId === lojaInicial) - Number(a.lojaId === lojaInicial));
  return (
    <Gaveta
      titulo="As avaliações do Google"
      aoFechar={aoFechar}
      voltarPara={voltarPara}
      rodape={
        <Button type="button" variant="outline" className={BOTAO_DO_PE} onClick={aoFechar}>
          Fechar
        </Button>
      }
    >
      <div id={CORPO} className="space-y-4 text-sm focus:outline-none" tabIndex={-1} data-foco-inicial>
        {espera ? (
          <Faixa tom="info" titulo="Esperando o Google liberar">
            O Google ainda não liberou a leitura para o Regem. Quando liberar, as avaliações entram na lista sozinhas.
          </Faixa>
        ) : (
          <p className="break-words">Cada loja tem o perfil dela no Google. Quem liga entra com a conta que administra esse perfil, na página do próprio Google.</p>
        )}
        {!pode && <p className={`break-words ${texto2}`}>Quem liga, troca e desliga é o presidente.</p>}
        {lojas.map((l) => (
          <LojaNoGoogle key={l.lojaId} l={l} hoje={hoje} pode={pode} espera={espera} aoMudar={aoMudar} aoLerDeNovo={aoLerDeNovo} aoDesligar={() => setDesligar(l)} />
        ))}
        <p className={`break-words ${texto2}`}>A nota do Google fica no Google: a regra dele não deixa somar com as outras.</p>
      </div>
      {desligar && (
        <Desligar
          l={desligar}
          aoFechar={() => setDesligar(null)}
          aoGravar={() => {
            setDesligar(null);
            toast.success(`O Google da ${desligar.loja} foi desligado.`);
            aoMudar();
          }}
        />
      )}
    </Gaveta>
  );
}

function LojaNoGoogle({
  l,
  hoje,
  pode,
  espera,
  aoMudar,
  aoLerDeNovo,
  aoDesligar,
}: {
  l: GoogleDaLoja;
  hoje: string;
  pode: boolean;
  espera: boolean;
  aoMudar: () => void;
  aoLerDeNovo: () => void;
  aoDesligar: () => void;
}) {
  const [indo, setIndo] = useState(false);
  const [erro, setErro] = useState('');
  const [trocando, setTrocando] = useState(false);
  const escolhe = pode && !espera && (l.situacao === 'escolher' || (l.situacao === 'ligada' && trocando));

  async function ligar() {
    if (indo) return;
    setIndo(true);
    setErro('');
    try {
      const { url } = await apiAvaliacoes.google.ligar(l.lojaId);
      window.location.href = url; // a página do Google: o botão continua parado até ela abrir
    } catch (e) {
      setErro(handleApiError(e, 'Não consegui começar a ligação agora. Tente de novo.'));
      setIndo(false);
    }
  }
  const lida = lidaEm(l.lida, hoje);
  const botaoDeLigar = (rotulo: string, principal: boolean) => (
    <Button type="button" size="sm" variant={principal ? 'default' : 'outline'} className={NA_LINHA} disabled={indo} aria-label={`${rotulo}: ${l.loja}`} onClick={() => void ligar()}>
      {indo ? 'Abrindo o Google…' : rotulo}
    </Button>
  );

  return (
    <Secao titulo={l.loja}>
      <div className="space-y-3" data-google={l.situacao}>
        {l.situacao === 'desligado' && <p>Ainda não está ligada.</p>}
        {l.situacao === 'caiu' && (
          <Faixa tom="critico" titulo="O Google não aceita mais o acesso desta loja">
            Ligue de novo, com a conta que administra o perfil. O que já foi lido continua na lista.
          </Faixa>
        )}
        {l.situacao === 'escolher' && !escolhe && <p>Falta dizer qual é o perfil desta loja.</p>}
        {l.situacao === 'ligada' && (
          <>
            <p className="break-words">
              <b>{l.perfil ?? 'Perfil sem nome'}</b>
              <span className={`block ${texto2}`}>{lida ? `Lido ${lida}` : 'A primeira leitura chega em alguns minutos.'}</span>
            </p>
            {l.falha && !espera && (
              <Faixa tom="aviso" titulo="O Google não respondeu na última leitura">
                O que está na lista é da leitura de antes.
              </Faixa>
            )}
          </>
        )}
        {escolhe && (
          <EscolherOPerfil
            lojaId={l.lojaId}
            aoGravar={(perfil) => {
              setTrocando(false);
              document.getElementById(CORPO)?.focus(); // o botão que a pessoa tocou some com a escolha
              toast.success(`A ${l.loja} ficou com o perfil "${perfil}". As avaliações chegam em alguns minutos.`);
              aoMudar();
            }}
            aoMudar={aoMudar}
          />
        )}
        {erro && (
          <p role="alert" className="break-words rounded-md bg-destructive/10 px-3 py-2">
            {erro}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          {pode && !espera && l.situacao === 'desligado' && botaoDeLigar('Ligar ao Google', true)}
          {pode && !espera && l.situacao === 'caiu' && botaoDeLigar('Ligar de novo', true)}
          {pode && !espera && l.situacao === 'escolher' && botaoDeLigar('Entrar com outra conta', false)}
          {l.situacao === 'ligada' && l.falha && !espera && pode && (
            <Button type="button" size="sm" variant="outline" className={NA_LINHA} aria-label={`Tentar de novo: ${l.loja}`} onClick={aoLerDeNovo}>
              Tentar de novo
            </Button>
          )}
          {l.situacao === 'ligada' && (
            <a href={NO_GOOGLE} target="_blank" rel="noopener noreferrer" className={cn(buttonVariants({ variant: 'outline', size: 'sm' }), NA_LINHA)}>
              Abrir no Google
              <span className="sr-only"> (em outra aba)</span>
            </a>
          )}
          {pode && !espera && l.situacao === 'ligada' && (
            <Button type="button" size="sm" variant="outline" className={NA_LINHA} aria-expanded={trocando} aria-label={`${trocando ? 'Deixar como está' : 'Trocar de perfil'}: ${l.loja}`} onClick={() => setTrocando((v) => !v)}>
              {trocando ? 'Deixar como está' : 'Trocar de perfil'}
            </Button>
          )}
          {pode && l.situacao !== 'desligado' && (
            <Button type="button" size="sm" variant="outline" className={NA_LINHA} aria-label={`Desligar: ${l.loja}`} onClick={aoDesligar}>
              Desligar
            </Button>
          )}
        </div>
      </div>
    </Secao>
  );
}

/** Os perfis que a conta administra. O de outra loja aparece, e não se escolhe. */
function EscolherOPerfil({ lojaId, aoGravar, aoMudar }: { lojaId: string; aoGravar: (perfil: string) => void; aoMudar: () => void }) {
  const nome = useId();
  const [vez, setVez] = useState(0);
  const { l, carregar } = useLeitura<PerfisDaConta>(() => apiAvaliacoes.google.perfis(lojaId), vez, 'Não consegui ler os perfis agora.');
  const [perfil, setPerfil] = useState('');
  const envio = useEnvio();
  if (l.tipo === 'lendo')
    return (
      <div aria-busy="true">
        <p className="sr-only" role="status">
          Lendo os perfis desta conta
        </p>
        <SkeletonList rows={2} />
      </div>
    );
  if (l.tipo === 'erro') return <Falhou msg={l.msg} tentar={carregar} />;
  const { perfis, atual } = l.v;
  const vale = perfil || atual || '';
  if (!perfis.length) return <p className="break-words">Esta conta do Google não administra nenhum perfil de loja. Entre com outra conta.</p>;
  const gravar = () => {
    if (!vale) return;
    void envio.mandar(
      { lojaId, perfil: vale },
      () => apiAvaliacoes.google.escolher({ lojaId, perfil: vale }),
      (r) => aoGravar(r.perfil),
      (e: ApiError) => {
        // O acesso caiu, ou outra pessoa desligou: a loja mudou, e não a escolha.
        if (e.code === 'GOOGLE_CAIU' || e.code === 'GOOGLE_DESLIGADO') aoMudar();
        else if (e.code === 'PERFIL_DE_OUTRA_LOJA' || e.code === 'PERFIL_INVALIDO') setVez((v) => v + 1);
        return false;
      },
    );
  };
  return (
    <div className="space-y-3">
      {l.velha && <p className="break-words">{l.velha} A lista abaixo é a de antes.</p>}
      <fieldset className="space-y-2">
        <legend className="pb-1 font-semibold">Qual é o perfil desta loja</legend>
        {perfis.map((p) => (
          <label
            key={p.perfil}
            className={cn('flex min-h-11 items-start gap-3 rounded-md border bg-card p-3', p.deOutraLoja ? 'border-input' : 'cursor-pointer', vale === p.perfil ? 'border-foreground' : 'border-input')}
          >
            <input
              type="radio"
              name={nome}
              value={p.perfil}
              checked={vale === p.perfil}
              disabled={p.deOutraLoja}
              onChange={() => setPerfil(p.perfil)}
              className="mt-0.5 h-5 w-5 flex-none accent-[hsl(var(--primary))]"
            />
            <span className="min-w-0">
              <b className="block break-words">{p.nome}</b>
              {p.endereco && <span className={`block break-words ${texto2}`}>{p.endereco}</span>}
              {p.deOutraLoja && <span className="block break-words font-semibold">Já é de outra loja da empresa.</span>}
            </span>
          </label>
        ))}
      </fieldset>
      {envio.erro && (
        <p role="alert" className="break-words rounded-md bg-destructive/10 px-3 py-2">
          {envio.erro}
        </p>
      )}
      <Button type="button" size="sm" className={NA_LINHA} disabled={!vale || envio.enviando} onClick={gravar}>
        {envio.enviando ? 'Um instante…' : 'É este'}
      </Button>
    </div>
  );
}

function Desligar({ l, aoFechar, aoGravar }: { l: GoogleDaLoja; aoFechar: () => void; aoGravar: () => void }) {
  const envio = useEnvio();
  const enviar = () => void envio.mandar({ lojaId: l.lojaId, desligar: true }, () => apiAvaliacoes.google.desligar(l.lojaId), aoGravar);
  return (
    <QuadroDoEnvio titulo={`Desligar o Google da ${l.loja}?`} confirmar="Desligar" pronto perigo voltarPara={CORPO} envio={envio} aoFechar={aoFechar} aoEnviar={enviar}>
      <p className="break-words focus:outline-none" tabIndex={-1} data-foco-inicial>
        As avaliações do Google desta loja saem do Regem. No Google, nada muda: elas e as respostas continuam lá.
      </p>
    </QuadroDoEnvio>
  );
}
