'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { sair } from '@/lib/api';
import { apiDados } from '@/lib/api-dados-da-loja';
import { corpoDoPasso, type CasoNaTela, type PassoDaLoja, type PassoNaTela } from '@/lib/casos-da-loja';
import { toast } from '@/lib/toast';
import { Input } from '@/components/ui/input';
import { texto2 } from '@/components/ui/lista';
import { Faixa } from '@/components/financeiro/contas/pecas';
import { CampoDoArquivo, useArquivo } from './arquivo-para-guardar';
import { Campo, DiaEHora, diaCabe, Escolhas, ligado, Quadro, SemPartir, useEnvio, type Alvo, type DoDialogo } from './pecas';

// OS PASSOS DO CASO, para quem está na loja (CD-11). Os três do Regem (tirar do aparelho, desligar o aparelho da loja, conferir o PIN) só aparecem como
// feitos quando o banco mostra. Os outros a pessoa marca, com o dia e a hora. Nada acontece antes do toque no diálogo.

type DoPasso = DoDialogo & { alvo: Alvo; caso: CasoNaTela };
const primeiroNome = (nome: string) => nome.trim().split(/\s+/)[0];

export function DialogoPerdiOCelular({ alvo, caso, aoFechar, aoMudar }: DoPasso) {
  const router = useRouter();
  const envio = useEnvio({ aoFechar, aoMudar });
  const quem = caso.quemUsava;
  const encerrar = () =>
    void envio.mandar(
      () => apiDados.tirarDosAparelhos(alvo.id, alvo.versao),
      (r) => {
        aoFechar();
        if (r.voce) {
          // A sessão daqui caiu junto: ler o caso de novo devolveria "sessão expirada".
          toast.success('Pronto. O Regem saiu de todos os seus aparelhos. Entre de novo com a sua senha.', 7000);
          return void sair().then(() => router.replace('/entrar'));
        }
        toast.success('Pronto. O Regem saiu do aparelho.');
        aoMudar();
      },
    );
  return (
    <Quadro titulo="Perdi o celular" botao="Encerrar agora" pronto envio={envio} aoFechar={aoFechar} aoEnviar={encerrar}>
      {quem?.voce ? (
        <>
          <p>Encerra o Regem e o Mister em todos os aparelhos em que você entrou.</p>
          <Faixa tom="aviso">Você também sai daqui e entra de novo com a sua senha. O caso continua aberto, e os outros passos esperam por você.</Faixa>
        </>
      ) : (
        <>
          <p>
            Encerra o Regem e o Mister em todos os aparelhos em que <b>{quem ? primeiroNome(quem.nome) : 'essa pessoa'}</b> entrou.
          </p>
          <p>Depois, essa pessoa entra de novo com a senha dela.</p>
        </>
      )}
      <p className={`text-xs ${texto2}`}>O WhatsApp dessa pessoa também sai do Mister. Para ligar de novo, use Mister › Pessoas.</p>
    </Quadro>
  );
}

const mesmoNome = (a: string, b: string) => a.trim().replace(/\s+/g, ' ').toLowerCase() === b.trim().replace(/\s+/g, ' ').toLowerCase();

export function DialogoDesligar({ alvo, caso, aoFechar, aoMudar }: DoPasso) {
  const envio = useEnvio({ aoFechar, aoMudar });
  const [escrito, setEscrito] = useState('');
  const aparelho = caso.aparelho ?? { nome: 'o aparelho', tipo: '' };
  // O computador do servidor atende a loja inteira: desligar por engano pede o nome dele, como em Equipamentos.
  const servidor = aparelho.tipo === 'servidor_local';
  const pronto = !servidor || mesmoNome(escrito, aparelho.nome);
  const desligar = () => {
    if (!pronto) return;
    void envio.mandar(
      () => apiDados.desligarAparelho(alvo.id, alvo.versao, servidor ? escrito.trim() : undefined),
      () => {
        toast.success('Pronto. O aparelho está desligado do Regem.');
        aoMudar();
        aoFechar();
      },
    );
  };
  const id = 'caso-desligar-nome';
  return (
    <Quadro titulo="Desligar o aparelho da loja" botao="Desligar" perigo pronto={pronto} envio={envio} aoFechar={aoFechar} aoEnviar={desligar}>
      <p>
        <b className="break-words">{aparelho.nome}</b>.{' '}
        {servidor
          ? 'Este é o computador do servidor da loja. Desligado, ele para de conversar com a nuvem: o pedido que vem pela internet não chega a ele, e o que a loja vende nele não sobe. A loja continua vendendo por ele.'
          : aparelho.tipo === 'estacao_impressao'
            ? 'Ele perde o acesso na hora e deixa de imprimir. Só volta com um código novo.'
            : 'Ele perde o acesso na hora. Só volta com um código novo.'}
      </p>
      <p className={`text-xs ${texto2}`}>Se ele aparecer, dá para reativar por 30 dias em Configurações › Equipamentos, na lista dos revogados.</p>
      {servidor && (
        <Campo id={id} rotulo="Para desligar, escreva o nome dele, como está aqui em cima">
          <Input
            id={id}
            className="max-w-72"
            value={escrito}
            maxLength={120}
            autoComplete="off"
            onChange={(e) => setEscrito(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') desligar();
            }}
          />
        </Campo>
      )}
    </Quadro>
  );
}

/** O PIN se troca no cadastro. Aqui o Regem só confere se ele mudou desde que o caso abriu, e não vê o número. */
export function DialogoDoPinDeQuemUsava({ alvo, caso, aoFechar, aoMudar }: DoPasso) {
  const envio = useEnvio({ aoFechar, aoMudar });
  const conferir = () =>
    void envio.mandar(
      () => apiDados.conferirOPin(alvo.id, alvo.versao),
      () => {
        toast.success('Conferido. O PIN mudou.');
        aoMudar();
        aoFechar();
      },
    );
  return (
    <Quadro titulo="Trocar o PIN de quem usava" botao="Já troquei" pronto envio={envio} aoFechar={aoFechar} aoEnviar={conferir}>
      <p>
        Troque em Cadastros › Colaboradores, na ficha de <b>{caso.quemUsava ? primeiroNome(caso.quemUsava.nome) : 'quem usava'}</b>. Depois volte aqui e toque em Já troquei.
      </p>
      <p className={`text-xs ${texto2}`}>O Regem confere se o PIN mudou. Ele não mostra o número a ninguém.</p>
    </Quadro>
  );
}

/** "Já fiz": com o dia e a hora. No boletim, o número e a foto, se tiver. */
export function DialogoDoPasso({ alvo, caso, passo, aoFechar, aoMudar }: DoPasso & { passo: PassoNaTela }) {
  const envio = useEnvio({ aoFechar, aoMudar });
  const { hoje, hora: agora, desde } = caso.dias;
  const [quando, setQuando] = useState({ dia: hoje, hora: agora });
  const [numero, setNumero] = useState('');
  const foto = useArquivo({ comPdf: true });
  const boletim = passo.id === 'boletim';
  const tamanho = numero.trim().length;
  const curto = tamanho > 0 && tamanho < 3 ? 'O número tem 3 letras ou mais. Se não tem em mãos, deixe em branco.' : undefined;
  const erroDoDia = quando.dia && !diaCabe(quando.dia, desde, hoje) ? 'Do dia em que aconteceu até hoje.' : undefined;
  const pronto = !!quando.dia && !!quando.hora && !erroDoDia && !curto && foto.pronto;
  const guardar = () => {
    if (!pronto) return;
    void envio.mandar(
      () => apiDados.passoFeito(alvo.id, corpoDoPasso(alvo.versao, passo.id as PassoDaLoja, { ...quando, numero: boletim ? numero : '' }), boletim ? foto.arquivo : null),
      () => {
        toast.success('Guardado, com a hora.');
        aoMudar();
        aoFechar();
      },
    );
  };
  const id = 'caso-passo';
  return (
    <Quadro titulo={passo.titulo} botao="Guardar" pronto={pronto} envio={envio} aoFechar={aoFechar} aoEnviar={guardar}>
      <p>
        <SemPartir texto={`${passo.texto}.`} />
      </p>
      {boletim && (
        <>
          <Campo id={`${id}-numero`} rotulo="Número do boletim, se já tiver" erro={curto}>
            <Input
              id={`${id}-numero`}
              className="max-w-64"
              value={numero}
              maxLength={40}
              autoComplete="off"
              onChange={(e) => setNumero(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') guardar();
              }}
              {...ligado(`${id}-numero`, { erro: curto })}
            />
          </Campo>
          <CampoDoArquivo id={`${id}-foto`} rotulo="Foto do boletim" dica="Foto ou PDF, se tiver. Até 5 MB." a={foto} />
        </>
      )}
      <DiaEHora id={id} legenda="Feito em" dia={quando.dia} hora={quando.hora} aoMudar={setQuando} de={desde} ate={hoje} erro={erroDoDia} />
    </Quadro>
  );
}

export function DialogoDesmarcar({ alvo, passo, aoFechar, aoMudar }: DoDialogo & { alvo: Alvo; passo: PassoNaTela }) {
  const envio = useEnvio({ aoFechar, aoMudar });
  const desmarcar = () =>
    void envio.mandar(
      () => apiDados.desmarcarPasso(alvo.id, alvo.versao, passo.id as PassoDaLoja),
      () => {
        toast.success('Voltou para a lista do que falta.');
        aoMudar();
        aoFechar();
      },
    );
  return (
    <Quadro titulo="Desmarcar o passo" botao="Desmarcar" pronto envio={envio} aoFechar={aoFechar} aoEnviar={desmarcar}>
      <p>
        <b>{passo.titulo}</b> volta para a lista do que falta. O que foi marcado antes continua no registro.
      </p>
    </Quadro>
  );
}

export function DialogoDasFotos({ alvo, caso, aoFechar, aoMudar }: DoPasso) {
  const antes = caso.fotos?.tem ?? null;
  const envio = useEnvio({ aoFechar, aoMudar });
  const [tem, setTem] = useState<'sim' | 'nao' | null>(antes === null ? null : antes ? 'sim' : 'nao');
  const mudou = tem !== null && (tem === 'sim') !== antes;
  const guardar = () => {
    if (!mudou) return;
    void envio.mandar(
      () => apiDados.fotosDoAparelho(alvo.id, alvo.versao, tem === 'sim'),
      () => {
        toast.success('Guardado.');
        aoMudar();
        aoFechar();
      },
    );
  };
  return (
    <Quadro titulo="As fotos do aparelho" botao="Guardar" pronto={mudou} envio={envio} aoFechar={aoFechar} aoEnviar={guardar}>
      <p>O Regem não sabe o que havia na galeria: pergunte a quem usava. Foto de comprovante e de pedido com o nome do cliente também conta.</p>
      <Escolhas
        legenda="Tinha foto de cliente nele?"
        opcoes={[
          { v: 'sim', rotulo: 'Tinha' },
          { v: 'nao', rotulo: 'Não tinha' },
        ]}
        valor={tem}
        aoMudar={setTem}
        foco
      />
    </Quadro>
  );
}
