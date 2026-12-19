'use client';

import type { EnvelopeDoContrato } from '@/lib/api-contrato';
import { Button, buttonVariants } from '@/components/ui/button';
import { texto2 } from '@/components/ui/lista';
import { quandoCurto, quandoDoEvento } from '@/components/admissao/textos';
import { FaixaDoContrato } from './faixa-do-contrato';
import { comQuando, motivoDoEnvioDoContrato } from './textos-do-contrato';
import type { AcoesDoContrato } from './use-acoes-do-contrato';

// "ASSINATURA PELA INTERNET" (protótipo `mockups/regem-contratacao-intermitente.html`, linhas 3069–3110): rascunho →
// "Mandar para assinar"; enviado → o que falta, o prazo e o lembrete (e o "Assinar pela loja" para quem assina); assinado →
// a faixa de ok, as provas guardadas e "Baixar o PDF assinado"; recusado (só o termo) → nada travou; vencido → "Mandar de
// novo" ou "Imprimir o envelope". O histórico vem pronto do servidor (a trilha).

const PROVAS_QUE_FICAM_PARA_DEPOIS = [
  {
    titulo: 'Conferência de identidade no 1º contrato',
    texto: 'Selfie com o documento e prova de vida. Desligada: fica para o nível "tudo ligado" (CI-25).',
    preco: 'R$ 5,00 por pessoa',
  },
  {
    titulo: 'Carimbo do tempo',
    texto: 'A hora oficial atestada por terceiro. Fica para depois: o Serpro, a empresa de tecnologia do governo, vende sem preço público.',
    preco: null,
  },
];

function Prova({ guardada, titulo, children }: { guardada: boolean; titulo: string; children: React.ReactNode }) {
  return (
    <li className="flex gap-2">
      <span aria-hidden="true" className={`w-4 flex-none text-center font-bold ${guardada ? 'text-ok' : texto2}`}>
        {guardada ? '✓' : '·'}
      </span>
      <span className="min-w-0">
        <span className="sr-only">{guardada ? 'Guardada: ' : 'Não guardada: '}</span>
        <b className="block">{titulo}</b>
        <span className={texto2}>{children}</span>
      </span>
    </li>
  );
}

export function EnvelopePelaInternet({
  env,
  quem,
  quemLoja,
  prazoDias,
  internetVale,
  acoes,
  aoVoltar,
}: {
  env: EnvelopeDoContrato;
  quem: string;
  quemLoja: string;
  prazoDias: number;
  /** A assinatura pela internet vale agora (para o "Mandar de novo" do vencido). */
  internetVale: boolean;
  acoes: AcoesDoContrato;
  aoVoltar: () => void;
}) {
  const termo = env.tipo === 'termo_imagem';
  const naoSaiu = acoes.naoSaiu?.envId === env.id ? acoes.naoSaiu : null;
  const linkNaoSaiu = !naoSaiu && !!env.envioAoTrabalhador && env.envioAoTrabalhador !== 'enviado';

  const falta =
    !env.assinadoPessoaEm && !env.assinadoLojaEm
      ? `Falta a assinatura de ${quem} e a de ${quemLoja}.`
      : !env.assinadoPessoaEm
        ? `Falta a assinatura de ${quem}.`
        : `Falta a assinatura de ${quemLoja}, pela loja.`;

  return (
    <div className="space-y-3">
      {env.situacao === 'rascunho' && (
        <>
          <p className="m-0">
            O Regem manda o link de assinatura pelo WhatsApp a {quem}; {quemLoja} assina pela loja por esta gaveta. Cada um assina com um código de uso único que chega no
            próprio WhatsApp. O prazo é de {prazoDias} dias.
          </p>
          {env.erro && (
            <FaixaDoContrato tom="aviso" titulo="Não saiu da última vez">
              {env.erro}
            </FaixaDoContrato>
          )}
          <div className="flex flex-wrap gap-2">
            <Button type="button" disabled={acoes.ocupado} onClick={() => void acoes.mandar(env)}>
              Mandar para assinar
            </Button>
          </div>
        </>
      )}

      {env.situacao === 'enviado' && (
        <>
          <p className="m-0">
            {falta} {env.venceEm ? `${comQuando('Vence', quandoCurto(env.venceEm))}.` : ''}
          </p>
          {!env.souQuemAssina && !env.assinadoLojaEm && (
            <p className={`m-0 ${texto2}`}>{quemLoja} assina pela loja por esta gaveta, entrando no Regem com o próprio acesso: aqui aparece o botão &quot;Assinar pela loja&quot;.</p>
          )}
          <div className="flex flex-wrap gap-2">
            {env.linkLoja && (
              <a href={env.linkLoja} target="_blank" rel="noopener noreferrer" className={buttonVariants({ size: 'sm' })}>
                Assinar pela loja
              </a>
            )}
            {!env.assinadoPessoaEm && (
              <Button type="button" variant="outline" size="sm" disabled={acoes.ocupado} onClick={() => void acoes.lembrar(env)}>
                Mandar um lembrete a {quem}
              </Button>
            )}
            <Button type="button" variant="ghost" size="sm" disabled={acoes.ocupado} onClick={() => void acoes.conferir(env)}>
              Conferir agora
            </Button>
          </div>
          {linkNaoSaiu && (
            <p className={`m-0 ${texto2}`}>
              O link não saiu pelo WhatsApp da loja. &quot;Mandar um lembrete&quot; tenta de novo e, se não sair, dá o texto pronto para o seu WhatsApp.
            </p>
          )}
          {env.erro && (
            <FaixaDoContrato tom="aviso" titulo="A última conferência não deu certo">
              {env.erro} O Regem tenta de novo sozinho.
            </FaixaDoContrato>
          )}
        </>
      )}

      {naoSaiu && naoSaiu.resultado !== 'enviado' && (
        <div className="space-y-2 rounded-md border-l-4 border-warn bg-warn/10 px-3 py-2" role="status">
          <p className="m-0">{motivoDoEnvioDoContrato(naoSaiu.resultado, quem)}</p>
          {naoSaiu.waMe && (
            <Button type="button" variant="outline" size="sm" onClick={() => window.open(naoSaiu.waMe as string, '_blank', 'noopener,noreferrer')}>
              Mandar pelo meu WhatsApp
            </Button>
          )}
        </div>
      )}

      {env.situacao === 'assinado' && (
        <>
          <FaixaDoContrato tom="ok" titulo="Assinado pelas duas partes">
            {env.pdfAoTrabalhador === 'enviado'
              ? `O PDF assinado foi ao WhatsApp de ${quem}. `
              : env.pdfAoTrabalhador
                ? `O PDF assinado não saiu pelo WhatsApp da loja: baixe e mande a ${quem} pelo seu WhatsApp. `
                : ''}
            {termo
              ? 'O termo fica guardado com a admissão; ele não muda a lista do que falta.'
              : 'Na lista do que falta, o contrato e a declaração do vale-transporte ficaram feitos.'}
          </FaixaDoContrato>
          <section className="space-y-2" aria-labelledby={`contrato-provas-${env.id}`}>
            <h4 id={`contrato-provas-${env.id}`} className="m-0 text-sm font-bold">
              Provas guardadas
            </h4>
            <ul className="m-0 list-none space-y-2 p-0">
              <Prova guardada={env.provas.codigoPorWhatsapp} titulo="Código de uso único pelo WhatsApp">
                Um código para cada assinatura.
              </Prova>
              <Prova guardada={env.provas.ipEHorarios} titulo="IP, aparelho e horários">
                O IP é o endereço de internet do aparelho.
              </Prova>
              <Prova guardada={env.provas.resumoDoPdf} titulo="Resumo do PDF final (hash SHA-256)">
                Um código que denuncia qualquer mudança no arquivo; confere com o PDF guardado.
              </Prova>
              {PROVAS_QUE_FICAM_PARA_DEPOIS.map((p) => (
                <Prova key={p.titulo} guardada={false} titulo={p.titulo}>
                  {p.texto}
                  {p.preco && <span className="mt-0.5 block font-semibold">{p.preco}</span>}
                </Prova>
              ))}
            </ul>
          </section>
          <div className="flex flex-wrap gap-2">
            {env.temArquivo && (
              <Button type="button" variant="outline" disabled={acoes.ocupado} onClick={() => void acoes.baixarCopia(env)}>
                Baixar o PDF assinado
              </Button>
            )}
            <Button type="button" variant="ghost" onClick={aoVoltar}>
              Ver a lista do que falta
            </Button>
          </div>
        </>
      )}

      {env.situacao === 'recusado' && (
        <FaixaDoContrato tom="info" titulo={`${quem} não quis assinar o termo de imagem e voz`}>
          Nada travou: o contrato vale, e as convocações seguem. Nenhuma foto ou vídeo de {quem} vai ao marketing (CI-19).
        </FaixaDoContrato>
      )}

      {env.situacao === 'vencido' && (
        <>
          <FaixaDoContrato tom="critico" titulo={`O prazo venceu sem a assinatura ${env.assinadoPessoaEm ? 'pela loja' : `de ${quem}`}`}>
            {termo
              ? `Nada travou: o termo é opcional. Mande de novo ou imprima, se ${quem} ainda quiser.`
              : 'O 1º turno continua travado. Mande de novo ou imprima para assinar no papel.'}
          </FaixaDoContrato>
          <div className="flex flex-wrap gap-2">
            {internetVale && (
              <Button type="button" disabled={acoes.ocupado} onClick={() => void acoes.mandarDeNovo(env.tipo)}>
                Mandar de novo
              </Button>
            )}
            <Button type="button" variant={internetVale ? 'outline' : 'default'} disabled={acoes.ocupado} onClick={() => acoes.imprimir(env.tipo)}>
              {termo ? 'Imprimir o termo' : 'Imprimir o envelope'}
            </Button>
          </div>
        </>
      )}

      {env.trilha.length > 0 && (
        <section className="space-y-1.5" aria-labelledby={`contrato-trilha-${env.id}`}>
          <h4 id={`contrato-trilha-${env.id}`} className="m-0 text-sm font-bold">
            Histórico
          </h4>
          <ul className="m-0 list-none space-y-1 border-l-2 border-border p-0 pl-3">
            {env.trilha.map((t, n) => (
              <li key={`${t.em}-${n}`}>
                <time className={`mr-2 font-mono text-xs ${texto2}`} dateTime={t.em}>
                  {quandoDoEvento(t.em)}
                </time>
                {t.texto}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
