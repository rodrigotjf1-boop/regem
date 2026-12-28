'use client';

import { useId, useState } from 'react';
import { handleApiError } from '@/lib/api';
import { mascaraTelefone } from '@/lib/br';
import {
  CRITERIO_MAXIMO, NUMERO_DA_LICENCA_MAXIMO, contatoDeInicio, corpoDaLicenca, corpoDoContato, errosDoContato, licencaDeInicio, licencaJaVenceu, mesmaLicenca, mesmoContato,
  type CamposDaLicenca, type CamposDoContato, type CorpoDaLicenca, type CorpoDoContato, type ErrosDaLicenca, type FornecedorNaGaveta,
} from '@/lib/fornecedores-das-compras';
import { hojeNaLoja } from '@/lib/hoje-na-loja';
import { useLevarOFoco } from '@/lib/use-levar-o-foco';
import { Input } from '@/components/ui/input';
import { texto2 } from '@/components/ui/lista';
import { CampoDeFoto } from '@/components/compras/campo-de-foto';
import { DialogoComPin } from '@/components/compras/dialogo-com-pin';
import { Quadro } from '@/components/cozinha/pecas';
import { Campo, CampoDoDia, ligado } from '@/components/dados-da-loja/pecas';
import { Faixa } from '@/components/fiscal/conferencia/faixa';
import { AREA_DE_TEXTO, Marca, Par, Pares } from '@/components/financeiro/contas/pecas';

// O QUE SE MUDA NO FORNECEDOR, na gaveta de Cadastros › Fornecedores (CF-13 a CF-15): a licença sanitária, a hora que se pede a ele, por que a loja
// compra dele e o contato, que só o presidente muda, com o PIN. Quem trata a resposta da porta é a gaveta: aqui fica só a recusa que a pessoa
// resolve no próprio campo.

type Passo = { f: FornecedorNaGaveta; aoFechar: () => void };

function useEnviar() {
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState('');
  async function enviar(mandar: () => Promise<void>) {
    if (enviando) return;
    setEnviando(true);
    setErro('');
    try {
      await mandar();
    } catch (e) {
      setErro(handleApiError(e, 'Não deu certo agora. Tente de novo.'));
    } finally {
      setEnviando(false);
    }
  }
  return { enviando, erro, enviar };
}

/** O mesmo dia, em outro ano. 29/02 só existe de quatro em quatro. */
const emAnos = (dia: string, anos: number): string => `${Number(dia.slice(0, 4)) + anos}${dia.slice(4) === '-02-29' ? '-02-28' : dia.slice(4)}`;

/** Um diálogo só, para a primeira licença, a que chegou no lugar da antiga e a correção do que foi escrito errado. */
export function DialogoDaLicenca({ f, aoFechar, aoGuardar }: Passo & { aoGuardar: (corpo: CorpoDaLicenca) => Promise<void> }) {
  const base = useId();
  const id = (parte: string) => `${base}-${parte}`;
  const hoje = hojeNaLoja();
  const guardada = f.licencaGuardada;
  const [c, setC] = useState<CamposDaLicenca>(() => licencaDeInicio(guardada));
  const [erros, setErros] = useState<ErrosDaLicenca>({});
  const { enviando, erro, enviar } = useEnviar();
  const irPara = useLevarOFoco();
  const mudar = (novo: Partial<CamposDaLicenca>) => {
    setC((antes) => ({ ...antes, ...novo }));
    setErros({});
  };

  function guardar() {
    const r = corpoDaLicenca(c, guardada?.id ?? null);
    if (r.corpo) return void enviar(() => aoGuardar(r.corpo));
    setErros(r.erros);
    irPara(id(r.erros.foto ? 'foto' : 'validade'));
  }

  return (
    <Quadro titulo={guardada ? 'Trocar a licença' : 'Guardar a licença'} botao="Guardar" pronto={!mesmaLicenca(guardada, c)} enviando={enviando} erro={erro} aoFechar={aoFechar} aoEnviar={guardar}>
      <p className={`break-words ${texto2}`}>{f.nome}</p>
      <div className="space-y-1">
        <CampoDeFoto id={id('foto')} nome="foto da licença" endereco={c.foto || null} ocupado={enviando} aoChegar={(foto) => mudar({ foto })}
          dica="Que dê para ler o número e a validade." semFoto="Sem a foto, a licença não fica guardada." />
        {erros.foto && <p role="alert" className="break-words text-xs font-semibold text-destructive">{erros.foto}</p>}
      </div>
      <Campo id={id('numero')} rotulo="Número, se tiver">
        <Input id={id('numero')} value={c.numero} maxLength={NUMERO_DA_LICENCA_MAXIMO} autoComplete="off" onChange={(e) => mudar({ numero: e.target.value })} />
      </Campo>
      {!c.semPrazo && (
        <CampoDoDia id={id('validade')} rotulo="Vale até" valor={c.validade} aoMudar={(validade) => mudar({ validade })} de={emAnos(hoje, -10)} ate={emAnos(hoje, 20)} erro={erros.validade} />
      )}
      <Marca id={id('sem-prazo')} marcada={c.semPrazo} aoMudar={(semPrazo) => mudar({ semPrazo })}>Ela não tem validade escrita</Marca>
      {licencaJaVenceu(c, hoje) && <Faixa tom="aviso" titulo="Esta licença já venceu" texto="Dá para guardar, e ela continua pedindo você até chegar uma que valha." />}
    </Quadro>
  );
}

export function DialogoDeTirarALicenca({ f, aoFechar, aoTirar }: Passo & { aoTirar: () => Promise<void> }) {
  const { enviando, erro, enviar } = useEnviar();
  return (
    <Quadro titulo="Tirar esta licença?" botao="Tirar" enviando={enviando} erro={erro} aoFechar={aoFechar} aoEnviar={() => void enviar(aoTirar)}>
      <Pares>
        <Par rotulo="Fornecedor">{f.nome}</Par>
        <Par rotulo="Vale até">{f.licencaGuardada?.vale}</Par>
        <Par rotulo="Guardou">{f.licencaGuardada?.guardou}</Par>
      </Pares>
      <p className="break-words">Use quando ela foi guardada por engano. Se havia outra antes desta, a outra volta a valer.</p>
    </Quadro>
  );
}

/** A hora é da pessoa. A mensagem aparece inteira no passo seguinte, antes de sair. */
export function DialogoDaHora({ f, titulo, aoFechar, aoPedir }: Passo & { titulo: string; aoPedir: (hora: string) => Promise<void> }) {
  const campo = useId();
  const [hora, setHora] = useState(f.outraHora?.proposta ?? '');
  const { enviando, erro, enviar } = useEnviar();
  const dica = 'Se ele aceitar, quem muda a hora do cadastro é você, em "Quando entrega".';
  return (
    <Quadro titulo={titulo} botao="Ver a mensagem" pronto={!!hora} enviando={enviando} erro={erro} aoFechar={aoFechar} aoEnviar={() => void enviar(() => aoPedir(hora))}>
      <Pares>
        <Par rotulo="Fornecedor">{f.nome}</Par>
        <Par rotulo="Combinado hoje">{f.outraHora?.combinado}</Par>
      </Pares>
      <Campo id={campo} rotulo="Que hora você quer" dica={dica}>
        <Input id={campo} type="time" className="max-w-40" data-foco-inicial value={hora} onChange={(e) => setHora(e.target.value)} {...ligado(campo, { dica })} />
      </Campo>
    </Quadro>
  );
}

export function DialogoDoCriterio({ f, aoFechar, aoGuardar }: Passo & { aoGuardar: (criterio: string) => Promise<void> }) {
  const campo = useId();
  const antes = f.ficha.criterio ?? '';
  const [texto, setTexto] = useState(antes);
  const { enviando, erro, enviar } = useEnviar();
  const dica = `Ex.: tem a licença em dia, entrega refrigerado e troca o que vem estragado.${antes ? ' Em branco, apaga.' : ''}`;
  return (
    <Quadro titulo="Por que você compra dele" botao="Guardar" pronto={texto.trim() !== antes} enviando={enviando} erro={erro} aoFechar={aoFechar} aoEnviar={() => void enviar(() => aoGuardar(texto.trim()))}>
      <p className={`break-words ${texto2}`}>{f.nome}</p>
      <Campo id={campo} rotulo="O seu critério, por escrito" dica={dica}>
        <textarea id={campo} rows={4} maxLength={CRITERIO_MAXIMO} className={AREA_DE_TEXTO} data-foco-inicial value={texto} onChange={(e) => setTexto(e.target.value)} {...ligado(campo, { dica })} />
      </Campo>
    </Quadro>
  );
}

/** Para onde vão os pedidos (CF-14). `recado`: o que mudou enquanto a pessoa preenchia. */
export function DialogoDoContato({ f, recado, voltarPara, aoFechar, aoMudar }: Passo & { recado?: string; voltarPara?: string; aoMudar: (corpo: CorpoDoContato) => Promise<void> }) {
  const base = useId();
  const id = (parte: string) => `${base}-${parte}`;
  const [c, setC] = useState<CamposDoContato>(() => contatoDeInicio(f));
  /** O erro espera a pessoa sair do campo. */
  const [lidos, setLidos] = useState<{ telefone?: boolean; email?: boolean }>({});
  const todos = errosDoContato(c);
  const erros = { telefone: lidos.telefone ? todos.telefone : undefined, email: lidos.email ? todos.email : undefined };
  const mudar = (novo: Partial<CamposDoContato>) => setC((antes) => ({ ...antes, ...novo }));

  return (
    <DialogoComPin titulo={`Mudar o contato: ${f.nome}`} botao="Mudar" oQue="Mudar o contato" pronto={!mesmoContato(f, c) && !todos.telefone && !todos.email} voltarPara={voltarPara} aoFechar={aoFechar}
      aoConfirmar={(pin) => aoMudar(corpoDoContato(c, f.contato.versao, pin))}>
      {recado && <Faixa tom="aviso" alerta titulo={recado} />}
      <p className="break-words">É para cá que vão os pedidos. O contato antigo recebe um aviso.</p>
      <Campo id={id('nome')} rotulo="Nome">
        <Input id={id('nome')} value={c.nome} maxLength={80} autoComplete="off" data-foco-inicial onChange={(e) => mudar({ nome: e.target.value })} />
      </Campo>
      <Campo id={id('email')} rotulo="E-mail" erro={erros.email}>
        <Input id={id('email')} type="email" value={c.email} maxLength={120} autoComplete="off" onChange={(e) => mudar({ email: e.target.value })} onBlur={() => setLidos((l) => ({ ...l, email: true }))}
          {...ligado(id('email'), { erro: erros.email })} />
      </Campo>
      <Campo id={id('telefone')} rotulo="WhatsApp" erro={erros.telefone}>
        <Input id={id('telefone')} type="tel" inputMode="tel" value={c.telefone} autoComplete="off" placeholder="Com DDD" onChange={(e) => mudar({ telefone: mascaraTelefone(e.target.value) })}
          onBlur={() => setLidos((l) => ({ ...l, telefone: true }))} {...ligado(id('telefone'), { erro: erros.telefone })} />
      </Campo>
      <Faixa tom="aviso" titulo="Recebeu este contato novo por mensagem?" texto="Ligue antes, no número que você já tinha." />
      {!c.email.trim() && !c.telefone.trim() && <p className="break-words" role="status">Sem e-mail e sem WhatsApp, o pedido não sai pelo Regem para ele.</p>}
    </DialogoComPin>
  );
}
