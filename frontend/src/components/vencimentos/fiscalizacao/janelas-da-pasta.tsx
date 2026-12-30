'use client';

import { useRef, useState } from 'react';
import { apiFiscal } from '@/lib/api-fiscalizacao';
import { confirmouEscrevendo } from '@/lib/dados-da-loja';
import { maisDias, primeiroDia } from '@/lib/fiscalizacao';
import {
  CAMPOS_DO_CLIENTE, DIAS_DA_PASTA, DIAS_DO_CLIENTE, emLista, faltaNaLiberacao, faltaNosDias, LETRAS_DO_MOTIVO, LETRAS_DO_TEXTO, maiuscula, nomesDe, oQueVai, osPedidos, PEDIDOS_POR_VEZ,
  type CampoDoCliente, type FormDoCliente, type MudancaNaPasta, type OsDias, type PastaNaTela, type PreparoDaPasta,
} from '@/lib/pasta-do-fiscal';
import { toast } from '@/lib/toast';
import { uuid } from '@/lib/uuid';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { texto2 } from '@/components/ui/lista';
import { Quadro } from '@/components/conciliacao/quadro';
import { Campo, CampoDoDia, copiar, Escolhas, EscrevaParaConfirmar, ligado } from '@/components/dados-da-loja/pecas';
import { AREA_DE_TEXTO, BOTAO_DO_PE, Faixa, Marca, Par, Pares } from '@/components/financeiro/contas/pecas';
import { BlocoDoPin, usePin } from '@/components/financeiro/contas/pin';
import { recadoDoPe, useEnvio, useTentativa, type DaJanela } from './pecas';

// AS JANELAS DA PASTA (protótipo `mockups/regem-quando-o-fiscal-chega.html`; QF-7, QF-9 e QF-10): mandar, com "enviar", o número e o PIN; o texto, que a pessoa pode mudar;
// os dias; outro papel; e o dado de cliente, liberado só para este papel. Mandar a pasta não para o prazo.

type DaPasta = DaJanela & { p: PastaNaTela; voltarPara: string };
type QueMuda = DaPasta & { ocupado: boolean; aoGuardar: (m: MudancaNaPasta, feito?: () => void) => void };

/** O número do "enviar" e a frase secreta chegam juntos, da mesma porta. */
function usePreparo(id: string, para: 'pasta' | 'cliente') {
  const [preparo, setPreparo] = useState<PreparoDaPasta | null>(null);
  const pin = usePin(async () => {
    const x = await apiFiscal.prepararPasta(id, para);
    setPreparo(x);
    return x.pin;
  });
  return { preparo, pin };
}

/** "Mandar a pasta": só para quem está no contato cadastrado, com a pasta como a pessoa a viu. */
export function JanelaDeMandar({ p, voltarPara, aoFechar, aoMudar }: DaPasta) {
  const { preparo, pin } = usePreparo(p.id, 'pasta');
  const envio = useEnvio({ aoFechar, aoMudar }, pin);
  // A pasta que a pessoa está vendo é a que ela manda, mesmo que a tela leia outra por trás.
  const vista = useRef(p).current;
  const chave = useRef(uuid());
  const escolhe = !!vista.envio?.jaFoi && vista.mudouDepois.length > 0;
  const [quanto, setQuanto] = useState<'novo' | 'tudo'>(escolhe ? 'novo' : 'tudo');
  const [escrito, setEscrito] = useState('');
  const pessoas = vista.envio?.pessoas ?? [];
  const numero = preparo?.numero ?? null;
  const pronto = numero !== null && confirmouEscrevendo('enviar', numero, escrito) && pin.completo && !pin.travado;
  const soONovo = quanto === 'novo';
  const enviar = () => {
    if (!pronto) return;
    void envio.mandar(
      () =>
        apiFiscal.mandarPasta(vista.id, {
          versao: vista.versao, visto: vista.visto, pessoas: pessoas.map((x) => x.id), escrito: escrito.trim(), pin: pin.pin, chave: chave.current, ...(vista.envio?.jaFoi && !soONovo ? { tudo: true as const } : {}),
        }),
      (r) => {
        // "Mandado" só com a entrega registrada: o que ainda não saiu é dito assim.
        if (r.pendente) toast.info(r.feito, 12_000);
        else toast.success(r.feito, 8000);
        aoMudar();
        aoFechar();
      },
    );
  };
  return (
    <Quadro titulo="Mandar a pasta" botao="Mandar" pronto={pronto} envio={envio} p={pin} voltarPara={voltarPara} aoFechar={aoFechar} aoEnviar={enviar}>
      <p className="break-words">
        Vai para <b>{emLista(pessoas.map((x) => x.nome))}</b>, no contato cadastrado.
      </p>
      {escolhe && (
        <Escolhas
          legenda="O que vai desta vez"
          opcoes={[
            { v: 'novo', rotulo: 'Só o que é novo', dica: maiuscula(nomesDe(vista.mudouDepois)) },
            { v: 'tudo', rotulo: 'A pasta inteira de novo' },
          ]}
          valor={quanto}
          aoMudar={setQuanto}
        />
      )}
      {vista.envio?.jaFoi && !escolhe && <Faixa tom="info">Quem recebe já tem tudo o que está aqui. Vai a pasta inteira de novo.</Faixa>}
      <Pares>
        <Par rotulo="Vai">{oQueVai(vista, soONovo)}</Par>
        <Par rotulo="Página separada">O que falta e os cuidados</Par>
        <Par rotulo="Fica de fora">
          {vista.envio?.deFora} {vista.envio?.deFora === 1 ? 'tipo de dado' : 'tipos de dado'}
        </Par>
      </Pares>
      {numero !== null && <EscrevaParaConfirmar id="pasta-enviar" verbo="enviar" para="mandar" numero={numero} valor={escrito} aoMudar={setEscrito} aoEnviar={() => pin.campo.current?.focus()} />}
      <BlocoDoPin p={pin} id="pasta-pin" oQue="Mandar a pasta" aoConfirmar={enviar} />
      <p className={`text-xs ${texto2}`}>O link vai por e-mail, e o código que o abre, pelo WhatsApp. Mandar não para o prazo: só o número do protocolo.</p>
    </Quadro>
  );
}

/** "Liberar dado de cliente": só os dias e os dados que o papel pede, com as palavras dele (QF-10). */
export function JanelaDoCliente({ p, voltarPara, aoFechar, aoMudar }: DaPasta) {
  const { pin } = usePreparo(p.id, 'cliente');
  const envio = useEnvio({ aoFechar, aoMudar }, pin);
  const vista = useRef(p).current;
  const chave = useRef(uuid());
  const [f, setF] = useState<FormDoCliente>({ campos: [], de: '', ate: '', pedidos: '', motivo: '' });
  const { caixa, tentou, tentar } = useTentativa<HTMLDivElement>();
  const falta = faltaNaLiberacao(f, vista.hoje);
  const erros = tentou ? falta : {};
  const por = (novo: Partial<FormDoCliente>) => setF((antes) => ({ ...antes, ...novo }));
  const marcar = (c: CampoDoCliente, sim: boolean) => por({ campos: CAMPOS_DO_CLIENTE.map((x) => x.v).filter((v) => (v === c ? sim : f.campos.includes(v))) });
  const enviar = () => {
    tentar();
    if (Object.keys(falta).length || !pin.completo || pin.travado) return;
    void envio.mandar(
      () => apiFiscal.liberarCliente(vista.id, { versao: vista.versao, campos: [...f.campos], de: f.de, ate: f.ate, pedidos: osPedidos(f.pedidos), motivo: f.motivo.trim(), pin: pin.pin, chave: chave.current }),
      (r) => {
        toast.success(r.feito);
        aoMudar();
        aoFechar();
      },
    );
  };
  return (
    <Quadro
      titulo="Liberar dado de cliente"
      botao="Liberar"
      pronto={pin.completo && !pin.travado}
      envio={{ enviando: envio.enviando, erro: recadoDoPe(erros, envio.erro) }}
      p={pin}
      voltarPara={voltarPara}
      aoFechar={aoFechar}
      aoEnviar={enviar}
    >
      <div ref={caixa} tabIndex={-1} data-foco-inicial className="space-y-4 outline-none">
        <p className="break-words">
          Vale só para este papel: <b>{vista.titulo}</b>.
        </p>
        {vista.liberado && <Faixa tom="info">O que você liberar agora vale no lugar do que já estava liberado.</Faixa>}
        <Campo id="pasta-motivo" rotulo="O que o papel pede, com as palavras dele" erro={erros.motivo}>
          <textarea
            id="pasta-motivo"
            rows={3}
            maxLength={LETRAS_DO_MOTIVO.ate}
            value={f.motivo}
            onChange={(e) => por({ motivo: e.target.value })}
            className={AREA_DE_TEXTO}
            {...ligado('pasta-motivo', { erro: erros.motivo })}
          />
        </Campo>
        <fieldset className="min-w-0 space-y-2" aria-describedby={erros.campos ? 'pasta-campos-erro' : undefined}>
          <legend className="mb-1 text-sm font-semibold">Qual dado</legend>
          {CAMPOS_DO_CLIENTE.map((c) => (
            <Marca key={c.v} id={`pasta-campo-${c.v}`} marcada={f.campos.includes(c.v)} aoMudar={(sim) => marcar(c.v, sim)}>
              {c.rotulo}
            </Marca>
          ))}
          {erros.campos && (
            <p id="pasta-campos-erro" className="break-words text-xs font-semibold text-destructive">
              {erros.campos}
            </p>
          )}
        </fieldset>
        <CamposDosDias id="pasta-cliente" d={f} aoMudar={por} hoje={vista.hoje} erro={erros} dica={`Até ${DIAS_DO_CLIENTE} dias.`} />
        <Campo id="pasta-pedidos" rotulo="Só estes pedidos, se o papel disser quais" dica={`O número de cada um, separado por vírgula. Até ${PEDIDOS_POR_VEZ}. Em branco, vão todos os desses dias.`} erro={erros.pedidos}>
          <Input id="pasta-pedidos" value={f.pedidos} autoComplete="off" maxLength={900} onChange={(e) => por({ pedidos: e.target.value })} {...ligado('pasta-pedidos', { dica: true, erro: erros.pedidos })} />
        </Campo>
        <p className={`text-xs ${texto2}`}>Pergunte antes a quem vai responder. Mando só o que o papel pede, e fica anotado quem liberou.</p>
      </div>
      <BlocoDoPin p={pin} id="pasta-cliente-pin" oQue="Liberar dado de cliente" aoConfirmar={enviar} />
    </Quadro>
  );
}

function CamposDosDias({ id, d, aoMudar, hoje, erro, dica }: { id: string; d: OsDias; aoMudar: (n: Partial<OsDias>) => void; hoje: string; erro: { de?: string; ate?: string }; dica?: string }) {
  const de = primeiroDia(hoje);
  return (
    <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2">
      <CampoDoDia id={`${id}-de`} rotulo="Do dia" valor={d.de} aoMudar={(v) => aoMudar({ de: v })} de={de} ate={hoje} erro={erro.de} />
      <CampoDoDia id={`${id}-ate`} rotulo="Até o dia" valor={d.ate} aoMudar={(v) => aoMudar({ ate: v })} de={d.de || de} ate={d.de && maisDias(d.de, DIAS_DA_PASTA) < hoje ? maisDias(d.de, DIAS_DA_PASTA) : hoje} dica={dica} erro={erro.ate} />
    </div>
  );
}

/** "Mudar os dias": de quando até quando a pasta junta os registros. */
export function JanelaDosDias({ p, ocupado, voltarPara, aoFechar, aoGuardar }: QueMuda) {
  const [d, setD] = useState<OsDias>({ de: p.dias.de, ate: p.dias.ate });
  const { caixa, tentou, tentar } = useTentativa<HTMLDivElement>();
  const falta = faltaNosDias(d, { hoje: p.hoje, max: DIAS_DA_PASTA });
  const enviar = () => {
    tentar();
    if (!Object.keys(falta).length) aoGuardar({ de: d.de, ate: d.ate }, aoFechar);
  };
  return (
    <Quadro titulo="Mudar os dias" botao="Guardar" pronto envio={{ enviando: ocupado, erro: '' }} voltarPara={voltarPara} aoFechar={aoFechar} aoEnviar={enviar}>
      <div ref={caixa} tabIndex={-1} data-foco-inicial className="space-y-4 outline-none">
        <p className="break-words">Ponha os dias que o papel pede. Todos os registros da pasta passam a ser desses dias.</p>
        <CamposDosDias id="pasta-dias" d={d} aoMudar={(n) => setD((antes) => ({ ...antes, ...n }))} hoje={p.hoje} erro={tentou ? falta : {}} />
      </div>
    </Quadro>
  );
}

/** "Pôr outro papel": um dos que o Regem guarda. O que não tiver registro aparece como falta, e não some. */
export function JanelaPorOutro({ p, ocupado, voltarPara, aoFechar, aoGuardar }: QueMuda) {
  const [qual, setQual] = useState('');
  return (
    <Quadro titulo="Pôr outro papel" botao="Pôr na pasta" pronto={!!qual} envio={{ enviando: ocupado, erro: '' }} voltarPara={voltarPara} aoFechar={aoFechar} aoEnviar={() => aoGuardar({ por: qual }, aoFechar)}>
      <Campo id="pasta-outro" rotulo="Qual papel" dica="Vai o que está no Regem, de cada dia da pasta. O que não tiver registro aparece como falta.">
        <Select id="pasta-outro" value={qual} onChange={(e) => setQual(e.target.value)} {...ligado('pasta-outro', { dica: true })}>
          <option value="">Escolha</option>
          {p.outros.map((o) => (
            <option key={o.chave} value={o.chave}>
              {o.nome}
            </option>
          ))}
        </Select>
      </Campo>
    </Quadro>
  );
}

const semVolta = (t: string): string => t.replace(/\r\n/g, '\n').trim();
/** O texto que vai junto, ou a resposta que a loja assina. O Regem escreve com os registros de agora, e a pessoa muda o que quiser. */
export function JanelaDoTexto({ p, ocupado, voltarPara, aoFechar, aoGuardar }: QueMuda) {
  const [texto, setTexto] = useState(p.texto.texto);
  const [saindo, setSaindo] = useState(false);
  const { mudar } = p.pode;
  const mudou = semVolta(texto) !== semVolta(p.texto.texto);
  // Conferido o texto de antes contra os registros de agora, ele volta a valer.
  const pronto = semVolta(texto).length > 1 && (mudou || p.texto.mudou);
  const guardar = () => aoGuardar({ texto: semVolta(texto), textoDe: p.texto.marca }, () => {
    toast.success('Texto guardado.');
    aoFechar();
  });
  const sair = () => {
    if (mudou && mudar && !saindo) return setSaindo(true);
    aoFechar();
  };
  return (
    <Quadro
      titulo={p.recebe ? 'O texto que vai junto' : 'A resposta da loja'}
      botao={mudar ? 'Guardar' : undefined}
      pronto={pronto}
      envio={{ enviando: ocupado, erro: '' }}
      voltarPara={voltarPara}
      aoFechar={sair}
      aoEnviar={guardar}
      extra={
        <Button type="button" variant={mudar && pronto ? 'outline' : 'default'} className={BOTAO_DO_PE} onClick={() => void copiar(texto, 'Texto copiado.')}>
          Copiar
        </Button>
      }
    >
      {p.texto.mudou && (
        <Faixa tom="aviso" titulo="Os registros mudaram depois que você escreveu">
          Confira o texto e toque em Guardar, ou volte ao do Regem.
        </Faixa>
      )}
      <Campo id="pasta-texto" rotulo="O texto" dica={p.texto.dica}>
        <textarea
          id="pasta-texto"
          rows={14}
          readOnly={!mudar}
          maxLength={LETRAS_DO_TEXTO}
          value={texto}
          onChange={(e) => {
            setSaindo(false);
            setTexto(e.target.value);
          }}
          className={AREA_DE_TEXTO}
          {...ligado('pasta-texto', { dica: true })}
        />
      </Campo>
      {mudar && p.texto.editado && (
        <Button type="button" size="sm" variant="outline" className={BOTAO_DO_PE} disabled={ocupado} onClick={() => aoGuardar({ texto: null }, aoFechar)}>
          Voltar ao texto do Regem
        </Button>
      )}
      {saindo && (
        <Faixa tom="aviso" aoVivo>
          Você mexeu no texto e não guardou. Toque em Voltar de novo para sair sem guardar.
        </Faixa>
      )}
    </Quadro>
  );
}
