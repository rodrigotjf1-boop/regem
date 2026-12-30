'use client';

import { useEffect, useRef, useState } from 'react';
import { ApiError, handleApiError } from '@/lib/api';
import { apiDados } from '@/lib/api-dados-da-loja';
import { mascaraTelefone, telefoneValido } from '@/lib/br';
import { avisoDaParteFeita, CODIGO_ACABOU, soNumeros, type CodigoValendo, type PessoaDaEquipe, type QuemPediu } from '@/lib/dados-da-loja';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { toast } from '@/lib/toast';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { texto2 } from '@/components/ui/lista';
import { SkeletonList } from '@/components/ui/skeleton';
import { BOTAO_DO_PE, Faixa } from '@/components/financeiro/contas/pecas';
import { Campo, CampoDoDia, diaCabe, Escolhas, ligado, Quadro, useEnvio, type Alvo, type DoDialogo } from './pecas';

// A PARTE DA LOJA no pedido de dados (CD-4, CD-10 e CD-13): conferir quem é, pelo código no telefone do cadastro ou pelo documento visto na loja, dizer
// de qual cadastro é o pedido, e dizer que a gravação foi separada. Nenhum diálogo pede foto de documento nem recebe o vídeo.

/** O código no telefone do cadastro: a loja manda, a pessoa diz e a loja digita. O número só aparece para o presidente, mascarado. */
export function DialogoDoCodigo({ alvo, telefone, valendo, aoFechar, aoMudar }: DoDialogo & { alvo: Alvo; telefone: string | null; valendo: CodigoValendo | null }) {
  const envio = useEnvio({ aoFechar, aoMudar });
  // Um código já mandado e ainda valendo abre direto no campo.
  const [mandado, setMandado] = useState<{ ate: string | null; restam: number | null } | null>(valendo);
  const [codigo, setCodigo] = useState('');
  const [recado, setRecado] = useState('');
  const campo = useRef<HTMLInputElement>(null);
  const digitando = !!mandado;
  useEffect(() => {
    if (digitando) campo.current?.focus();
  }, [digitando]);

  const mandar = () => {
    setRecado('');
    void envio.mandar(
      () => apiDados.codigo(alvo.id, alvo.versao),
      (r) => {
        setCodigo('');
        setMandado(r.saiu ? { ate: null, restam: null } : null);
        setRecado(r.saiu ? '' : 'O código não saiu pelo WhatsApp da loja. Peça para a pessoa mandar um oi para a loja e tente de novo, ou veja o documento dela.');
        aoMudar();
      },
      (e) => {
        if (e.code !== 'CODIGO_HA_POUCO') return false;
        setMandado({ ate: null, restam: null });
        setRecado(handleApiError(e));
        return true;
      },
    );
  };
  const conferir = () => {
    if (codigo.length !== 6) return;
    setRecado('');
    void envio.mandar(
      () => apiDados.conferirCodigo(alvo.id, codigo),
      (r) => {
        toast.success(avisoDaParteFeita(r, 'O código bateu. O pedido já pode seguir.'));
        aoMudar();
        aoFechar();
      },
      (e) => {
        const acabou = !!e.code && CODIGO_ACABOU.has(e.code);
        if (!acabou && e.code !== 'CODIGO_ERRADO') return false;
        setCodigo('');
        setRecado(handleApiError(e));
        if (acabou) {
          setMandado(null);
          aoMudar();
        } else {
          setMandado((m) => ({ ate: m?.ate ?? null, restam: null }));
          campo.current?.focus();
        }
        return true;
      },
    );
  };

  const id = 'dados-codigo';
  return (
    <Quadro
      titulo={mandado ? 'Digite o código' : 'Mandar o código'}
      botao={mandado ? 'Conferir' : 'Mandar o código'}
      pronto={!mandado || codigo.length === 6}
      envio={envio}
      aoFechar={aoFechar}
      aoEnviar={mandado ? conferir : mandar}
    >
      {recado && (
        <Faixa tom="aviso" aoVivo>
          {recado}
        </Faixa>
      )}
      {mandado ? (
        <>
          <p>
            Peça à pessoa o código que chegou no telefone dela{mandado.ate ? `. Ele vale até as ${mandado.ate}` : ''}.
            {mandado.restam !== null && mandado.restam < 3 && ` ${mandado.restam === 1 ? 'Resta 1 tentativa' : `Restam ${mandado.restam} tentativas`}.`}
          </p>
          <Campo id={id} rotulo="Código" dica="6 números. Três erros fecham este código.">
            <Input
              id={id}
              ref={campo}
              className="max-w-40 font-mono tracking-widest"
              inputMode="numeric"
              autoComplete="off"
              value={codigo}
              onChange={(e) => setCodigo(soNumeros(e.target.value, 6))}
              onKeyDown={(e) => {
                if (e.key === 'Enter') conferir();
              }}
              {...ligado(id, { dica: true })}
            />
          </Campo>
          <Button type="button" variant="outline" className={BOTAO_DO_PE} disabled={envio.enviando} onClick={mandar}>
            Mandar outro código
          </Button>
        </>
      ) : (
        <>
          <p>
            O código vai pelo WhatsApp da loja ao telefone que já está no cadastro{telefone ? <b className="whitespace-nowrap">, {telefone}</b> : ''}. A pessoa diz o número, e você digita aqui.
          </p>
          <p className={`text-xs ${texto2}`}>Ele vale por 30 minutos e não aparece na conversa da loja.</p>
        </>
      )}
    </Quadro>
  );
}

/** "Eu vi o documento": sem foto e sem número. Nada vem marcado, para a resposta ser de quem viu. */
export function DialogoDoDocumento({ alvo, nome, de, hoje, aoFechar, aoMudar }: DoDialogo & { alvo: Alvo; nome: string | null; de: string; hoje: string }) {
  const envio = useEnvio({ aoFechar, aoMudar });
  const [ehEla, setEhEla] = useState<'sim' | 'nao' | null>(null);
  const [dia, setDia] = useState(hoje);
  const pronto = !!ehEla && diaCabe(dia, de, hoje);
  const guardar = () =>
    void envio.mandar(
      () => apiDados.documento(alvo.id, { versao: alvo.versao, ehEla: ehEla === 'sim', dia }),
      (r) => {
        toast.success(avisoDaParteFeita(r, ehEla === 'sim' ? 'Guardado. O pedido já pode seguir.' : 'Guardado. Nada sai enquanto não se souber quem é.'));
        aoMudar();
        aoFechar();
      },
    );
  return (
    <Quadro titulo={nome ? `O documento de ${nome}` : 'O documento da pessoa'} botao="Guardar" pronto={pronto} envio={envio} aoFechar={aoFechar} aoEnviar={guardar}>
      <p>Peça um documento com foto e compare com o rosto e com o nome. Não tire foto e não anote o número.</p>
      <Escolhas
        legenda="É a pessoa?"
        opcoes={[
          { v: 'sim', rotulo: 'É a pessoa mesmo' },
          { v: 'nao', rotulo: 'Não é, ou não quis mostrar', dica: 'Nada sai' },
        ]}
        valor={ehEla}
        aoMudar={setEhEla}
      />
      <CampoDoDia id="dados-documento-dia" rotulo="Visto em" valor={dia} aoMudar={setDia} de={de} ate={hoje} erro={dia && !diaCabe(dia, de, hoje) ? 'Do dia do pedido até hoje.' : undefined} />
    </Quadro>
  );
}

/** "A gravação foi separada?": onde ficou e em que dia. O vídeo fica com a loja. */
export function DialogoSeparei({ alvo, trecho, de, hoje, aoFechar, aoMudar }: DoDialogo & { alvo: Alvo; trecho: string; de: string; hoje: string }) {
  const envio = useEnvio({ aoFechar, aoMudar });
  const [onde, setOnde] = useState<'pendrive' | 'computador'>('pendrive');
  const [dia, setDia] = useState(hoje);
  const guardar = () =>
    void envio.mandar(
      () => apiDados.separei(alvo.id, { versao: alvo.versao, onde, dia }),
      (r) => {
        toast.success(avisoDaParteFeita(r, 'Guardado. O gravador já pode apagar a dele.'));
        aoMudar();
        aoFechar();
      },
    );
  return (
    <Quadro titulo="A gravação foi separada?" botao="Guardar" pronto={diaCabe(dia, de, hoje)} envio={envio} aoFechar={aoFechar} aoEnviar={guardar}>
      {trecho && <p>{trecho}</p>}
      <Escolhas
        legenda="Onde ficou"
        opcoes={[
          { v: 'pendrive', rotulo: 'Num pendrive, no cofre' },
          { v: 'computador', rotulo: 'No computador da loja', dica: 'Numa pasta com senha' },
        ]}
        valor={onde}
        aoMudar={setOnde}
      />
      <CampoDoDia id="dados-separei-dia" rotulo="Separada em" valor={dia} aoMudar={setDia} de={de} ate={hoje} erro={dia && !diaCabe(dia, de, hoje) ? 'Do dia da gravação até hoje.' : undefined} />
      <p className={`text-xs ${texto2}`}>Não mande por conversa, nem para mim.</p>
    </Quadro>
  );
}

/** A busca de quem trabalha ou trabalhou na loja. O nome repetido se separa pela função e pelo mês em que saiu. */
export function BuscaDaEquipe({ id, pessoa, aoEscolher }: { id: string; pessoa: PessoaDaEquipe | null; aoEscolher: (p: PessoaDaEquipe | null) => void }) {
  const [busca, setBusca] = useState('');
  const [lista, setLista] = useState<PessoaDaEquipe[] | null>(null);
  const [erro, setErro] = useState('');
  const [vez, setVez] = useState(0);
  const ler = useRef(soAMaisNova()).current;
  useEffect(() => {
    if (pessoa) return;
    const t = window.setTimeout(() => {
      setErro('');
      void ler(
        () => apiDados.equipe(busca.trim()),
        (r) => setLista(r.itens),
        (e) => {
          setLista(null);
          setErro(handleApiError(e, 'Não consegui ler a equipe agora.'));
        },
      );
    }, 300);
    return () => {
      window.clearTimeout(t);
      ler.invalidar();
    };
  }, [busca, pessoa, vez, ler]);

  if (pessoa)
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-primary bg-primary/10 p-3 text-sm">
        <span className="min-w-0 break-words font-semibold">
          {pessoa.nome}
          {pessoa.detalhe && <span className={`block text-xs font-normal ${texto2}`}>{pessoa.detalhe}</span>}
        </span>
        <Button type="button" size="sm" variant="outline" onClick={() => aoEscolher(null)}>
          Escolher outra
        </Button>
      </div>
    );
  return (
    <div className="min-w-0 space-y-2">
      <Label htmlFor={id}>Quem é, na equipe</Label>
      <Input id={id} value={busca} maxLength={80} autoComplete="off" placeholder="Buscar pelo nome" onChange={(e) => setBusca(e.target.value)} />
      {erro ? (
        <div role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm">
          <p className="break-words">{erro}</p>
          <Button type="button" size="sm" variant="outline" className="mt-2" onClick={() => setVez((v) => v + 1)}>
            Tentar de novo
          </Button>
        </div>
      ) : !lista ? (
        <SkeletonList rows={2} />
      ) : !lista.length ? (
        <p className={`text-sm ${texto2}`}>Ninguém com esse nome.</p>
      ) : (
        <ul aria-label="Pessoas da equipe" className="max-h-60 space-y-1 overflow-y-auto overflow-x-hidden rounded-lg border border-border p-1">
          {lista.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                onClick={() => aoEscolher(p)}
                className="flex min-h-11 w-full flex-col justify-center rounded-md px-3 py-2 text-left text-sm hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span className="break-words font-semibold">{p.nome}</span>
                {p.detalhe && <span className={`break-words text-xs ${texto2}`}>{p.detalhe}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** De quem é o pedido: pelo telefone do cadastro, ou pelo nome de quem trabalha ou trabalhou na loja. O telefone só serve para achar. */
export function DialogoDoCadastro({ alvo, quem, jaTem, aoAbrir, aoFechar, aoMudar }: DoDialogo & { alvo: Alvo; quem: QuemPediu; jaTem: boolean; aoAbrir: (id: string) => void }) {
  const envio = useEnvio({ aoFechar, aoMudar });
  const daEquipe = quem === 'equipe';
  const [telefone, setTelefone] = useState('');
  const [pessoa, setPessoa] = useState<PessoaDaEquipe | null>(null);
  const [igual, setIgual] = useState<PedidoIgual | null>(null);
  const pronto = daEquipe ? !!pessoa : telefoneValido(telefone);
  const id = 'dados-cadastro-telefone';
  const achar = () => {
    if (!pronto) return;
    setIgual(null);
    void envio.mandar(
      () => apiDados.cadastro(alvo.id, { versao: alvo.versao, ...(daEquipe ? { colaboradorId: pessoa!.id } : { telefone: telefone.replace(/\D/g, '') }) }),
      () => {
        toast.success('Achei o cadastro. Confira se o nome é o de quem pediu.');
        aoMudar();
        aoFechar();
      },
      (e) => {
        const aberto = pedidoIgual(e);
        setIgual(aberto);
        return !!aberto;
      },
    );
  };
  return (
    <Quadro titulo={jaTem ? 'Trocar o cadastro' : 'Achar o cadastro'} botao={jaTem ? 'Trocar' : 'Achar'} pronto={pronto} envio={envio} aoFechar={aoFechar} aoEnviar={achar}>
      {jaTem && <p>O pedido passa a ser do outro cadastro, com o que a loja tem dele.</p>}
      {daEquipe ? (
        <BuscaDaEquipe id="dados-cadastro-equipe" pessoa={pessoa} aoEscolher={setPessoa} />
      ) : (
        <Campo id={id} rotulo="Telefone que está no cadastro" dica="Com o DDD. Serve só para achar: o pedido não guarda o número.">
          <Input
            id={id}
            className="max-w-60"
            inputMode="tel"
            autoComplete="off"
            placeholder="(11) 90000-0000"
            value={telefone}
            onChange={(e) => {
              setTelefone(mascaraTelefone(e.target.value));
              setIgual(null);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') achar();
            }}
            {...ligado(id, { dica: true })}
          />
        </Campo>
      )}
      {igual && <JaTemIgual igual={igual} aoAbrir={aoAbrir} />}
    </Quadro>
  );
}

export interface PedidoIgual { id: string; numero: number }
/** O pedido igual que já está aberto. Só o presidente recebe qual é. */
export function pedidoIgual(e: ApiError): PedidoIgual | null {
  if (e.code !== 'JA_ABERTO') return null;
  const d = e.details as Partial<PedidoIgual> | undefined;
  return d?.id && d.numero ? { id: d.id, numero: d.numero } : null;
}
export const JaTemIgual = ({ igual, aoAbrir }: { igual: PedidoIgual; aoAbrir: (id: string) => void }) => (
  <Faixa tom="aviso" titulo="Esta pessoa já tem um pedido igual aberto" aoVivo>
    <Button type="button" size="sm" variant="outline" className={cn('mt-2', BOTAO_DO_PE)} onClick={() => aoAbrir(igual.id)}>
      Abrir o pedido nº {igual.numero}
    </Button>
  </Faixa>
);
