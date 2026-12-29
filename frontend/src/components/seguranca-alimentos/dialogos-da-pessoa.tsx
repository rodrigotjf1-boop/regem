'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { Falhou, useLeitura } from '@/components/financeiro/contas/leitura';
import { ACEITA_COMPROVANTE, CampoDoArquivo, CampoDoDia, diaCabe, QuadroDoEnvio } from '@/components/prazos-pessoas/quadro-do-envio';
import { useEnvio } from '@/components/prazos-pessoas/use-envio';
import { DialogoDoExame } from '@/components/saude-trabalho/dialogo-do-exame';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { SkeletonList } from '@/components/ui/skeleton';
import { Dialogo } from '@/components/ui/sobreposto';
import { Escolhas } from '@/components/vencimentos/governo/pecas';
import { handleApiError, type ApiError } from '@/lib/api';
import { apiSaude } from '@/lib/api-saude-trabalho';
import { apiEquipe } from '@/lib/api-seguranca-alimentos';
import { somarDias } from '@/lib/dia-especial';
import { hojeNaLoja } from '@/lib/hoje-na-loja';
import { enderecoCabe, type AnotadoNaPessoa, type CertificadoLido, type GavetaDaPessoa, type Loja } from '@/lib/seguranca-alimentos';
import { toast } from '@/lib/toast';
import { DeQuem, Dica } from './pecas';

// OS DIÁLOGOS DA PESSOA (protótipo `mockups/regem-seguranca-dos-alimentos.html`): anotar o curso, mandar o curso e a data do exame.
//
// A foto do certificado só propõe os campos: quem confere e guarda é a pessoa, e a foto não fica em lugar nenhum. Do exame entra só a data,
// pelo mesmo diálogo da Saúde e segurança, e não há campo de foto nem de texto: a leitura nunca vê exame, atestado nem laudo.

const MB = 1024 * 1024;
const FOTO_OU_PDF = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
/** O servidor confere de novo, pelos bytes. */
const recusaDoCertificado = (f: File): string =>
  !FOTO_OU_PDF.includes(f.type) ? 'Este arquivo não é uma foto nem um PDF. Mande JPG, PNG, WebP ou PDF.' : f.size > 8 * MB ? 'O arquivo passa de 8 MB. Tire a foto de novo.' : '';

/** "8", "2,5": meia hora ou mais, com uma casa. Nulo: não é um número de horas. */
export function lerHoras(t: string): number | null {
  const n = t.trim().replace(',', '.');
  if (!/^\d{1,3}(\.\d)?$/.test(n)) return null;
  const v = Number(n);
  return v >= 0.5 && v <= 999 ? v : null;
}
const horasEscritas = (n: number): string => String(n).replace('.', ',');

export function AnotarOCurso({
  p,
  lojaId,
  leCertificado,
  voltarPara,
  aoFechar,
  aoGravar,
  aoErro,
}: {
  p: GavetaDaPessoa;
  lojaId: string;
  leCertificado: boolean;
  voltarPara: string;
  aoFechar: () => void;
  aoGravar: (r: AnotadoNaPessoa) => void;
  aoErro: (e: ApiError) => boolean;
}) {
  const id = useId();
  const envio = useEnvio();
  const [dia, setDia] = useState('');
  const [horas, setHoras] = useState('');
  const [escola, setEscola] = useState('');
  const [papel, setPapel] = useState<'' | 'sim' | 'nao'>('');
  const [foto, setFoto] = useState<File | null>(null);
  const [leitura, setLeitura] = useState<{ indo: boolean; aviso: string }>({ indo: false, aviso: '' });
  const vez = useRef(0);
  useEffect(() => () => void vez.current++, []);

  const campo = { rotulo: 'Quando foi feito', min: '1970-01-01', max: hojeNaLoja() };
  const n = lerHoras(horas);
  const pronto = diaCabe(campo, dia) && n !== null && papel !== '' && !leitura.indo;

  // A leitura mais nova vale, e só preenche o que a pessoa ainda não escreveu.
  async function ler(f: File | null) {
    setFoto(f);
    const minha = ++vez.current;
    if (!f) return setLeitura({ indo: false, aviso: '' });
    setLeitura({ indo: true, aviso: '' });
    try {
      const r: CertificadoLido = await apiEquipe.lerCertificado(lojaId, f);
      if (vez.current !== minha) return;
      setLeitura({ indo: false, aviso: r.aviso });
      if (r.especie !== 'certificado') return;
      setDia((d) => d || r.dia || '');
      setHoras((h) => h || (r.horas === null ? '' : horasEscritas(r.horas)));
      setEscola((e) => e || r.escola || '');
      setPapel((x) => x || 'sim');
    } catch (e) {
      if (vez.current === minha) setLeitura({ indo: false, aviso: handleApiError(e, 'Não consegui ler agora. Preencha os campos.') });
    }
  }

  const enviar = () => {
    if (!pronto || n === null || !papel) return;
    const nomeDaEscola = escola.trim();
    const oQue = { lojaId, dia, horas: n, certificado: papel, ...(nomeDaEscola ? { escola: nomeDaEscola } : {}), versao: p.versao };
    void envio.mandar(oQue, (pedido) => apiEquipe.anotarCurso(p.id, { ...oQue, pedido }), aoGravar, aoErro);
  };
  return (
    <QuadroDoEnvio titulo="Anotar o curso" confirmar="Guardar" pronto={pronto} voltarPara={voltarPara} envio={envio} aoFechar={aoFechar} aoEnviar={enviar}>
      <DeQuem nome={p.nome} />
      <p className="break-words">
        A regra pede: <b>{p.curso.pede}</b>
      </p>
      {leCertificado && (
        <div className="space-y-2">
          <CampoDoArquivo
            id={`${id}-foto`}
            rotulo="A foto do certificado (opcional)"
            dica="Eu leio o dia, as horas e a escola, e você confere. A foto não fica guardada."
            aceita={ACEITA_COMPROVANTE}
            arquivo={foto}
            recusa={recusaDoCertificado}
            aoEscolher={(f) => void ler(f)}
          />
          <p role="status" className="break-words font-semibold empty:hidden">
            {leitura.indo ? 'Lendo o certificado…' : leitura.aviso}
          </p>
        </div>
      )}
      <CampoDoDia id={`${id}-dia`} campo={campo} valor={dia} aoMudar={setDia} foco={!leCertificado} />
      <div className="space-y-1">
        <Label htmlFor={`${id}-horas`}>Quantas horas</Label>
        <Input
          id={`${id}-horas`}
          inputMode="decimal"
          autoComplete="off"
          placeholder="Exemplo: 8"
          value={horas}
          onChange={(e) => setHoras(e.target.value)}
          aria-invalid={(!!horas && n === null) || undefined}
          aria-describedby={`${id}-horas-dica`}
          className="max-w-40"
        />
        <p id={`${id}-horas-dica`} className="text-xs">
          {horas && n === null ? 'Escreva só o número, com uma casa se precisar: 2,5.' : 'O que está escrito no certificado, ou o que a escola disse.'}
        </p>
      </div>
      <Escolhas
        legenda="Tem o certificado?"
        opcoes={[
          { v: 'sim', rotulo: 'Sim, está com a loja' },
          { v: 'nao', rotulo: 'Ainda não chegou' },
        ]}
        valor={papel}
        aoMudar={setPapel}
      />
      <div className="space-y-1">
        <Label htmlFor={`${id}-escola`}>Que escola deu (opcional)</Label>
        <Input id={`${id}-escola`} autoComplete="off" maxLength={80} value={escola} onChange={(e) => setEscola(e.target.value)} aria-describedby={`${id}-escola-dica`} />
        <p id={`${id}-escola-dica`} className="text-xs">
          Só o nome da escola.
        </p>
      </div>
    </QuadroDoEnvio>
  );
}

export function MandarOCurso({
  pessoas,
  lojaId,
  prazoEmDias = 10,
  voltarPara,
  aoFechar,
  aoMandar,
}: {
  pessoas: readonly Loja[];
  lojaId: string;
  prazoEmDias?: number;
  voltarPara: string;
  aoFechar: () => void;
  aoMandar: (feito: string) => void;
}) {
  const id = useId();
  const envio = useEnvio();
  const hoje = hojeNaLoja();
  const [onde, setOnde] = useState<string | null>(null);
  const [prazo, setPrazo] = useState(() => somarDias(hoje, prazoEmDias));
  // O endereço que a loja já escolheu. Sem ele, a pessoa cola, e a loja passa a ter este.
  const { l } = useLeitura(() => apiEquipe.ajustes(lojaId), 0, 'Não consegui ler o endereço guardado. Cole o endereço aqui.');
  const guardado = l.tipo === 'ok' ? (l.v.cursoOnde ?? '') : '';
  const endereco = (onde ?? guardado).trim();
  const campo = { rotulo: 'Terminar até', min: hoje, max: somarDias(hoje, 366) };
  const certo = enderecoCabe(endereco);

  const enviar = () => {
    if (!certo || !diaCabe(campo, prazo)) return;
    const oQue = { lojaId, pessoas: pessoas.map((p) => p.id), onde: endereco, prazo };
    void envio.mandar(
      oQue,
      (pedido) => apiEquipe.mandarCurso({ ...oQue, pedido }),
      (r) => aoMandar(r.feito),
    );
  };
  return (
    <QuadroDoEnvio
      titulo={pessoas.length === 1 ? 'Mandar o curso' : `Mandar o curso a ${pessoas.length} pessoas`}
      confirmar="Mandar"
      pronto={certo && diaCabe(campo, prazo)}
      voltarPara={voltarPara}
      envio={envio}
      aoFechar={aoFechar}
      aoEnviar={enviar}
    >
      {pessoas.length === 1 && <DeQuem nome={pessoas[0].nome} />}
      <p className="break-words">Vai para Tarefas, no turno dela ou dele, com o endereço do curso que a loja escolheu.</p>
      <div className="space-y-1">
        <Label htmlFor={`${id}-onde`}>O endereço do curso</Label>
        <Input
          id={`${id}-onde`}
          type="url"
          autoComplete="off"
          placeholder="Cole aqui"
          maxLength={300}
          value={onde ?? guardado}
          onChange={(e) => setOnde(e.target.value)}
          aria-invalid={(!!endereco && !certo) || undefined}
          aria-describedby={`${id}-onde-dica`}
          data-foco-inicial
        />
        <p id={`${id}-onde-dica`} className="break-words text-xs">
          {endereco && !certo ? 'Cole o endereço inteiro, começando por https://.' : l.tipo === 'erro' ? l.msg : 'Fica guardado nos ajustes da loja.'}
        </p>
      </div>
      <CampoDoDia id={`${id}-prazo`} campo={campo} valor={prazo} aoMudar={setPrazo} />
      <Dica>Curso feito a pedido da loja conta como hora de trabalho. Cabe no turno?</Dica>
    </QuadroDoEnvio>
  );
}

const NAO_ABRIU = 'Não consegui abrir a data do exame agora.';
/** A falha do servidor sem motivo ("Ocorreu um erro interno.") não vai à tela: o diálogo diz o que não abriu. */
const lerDaSaude = (pessoaId: string) =>
  apiSaude.ver(pessoaId).catch((e: ApiError) => {
    throw e.status >= 500 && e.code === 'INTERNAL_ERROR' ? new Error(NAO_ABRIU) : e;
  });

/** A data do exame é a da Saúde e segurança: o mesmo diálogo, a mesma rota e a mesma permissão. Aqui só se abre por esta gaveta. */
export function AnotarOExame({ pessoaId, voltarPara, aoFechar, aoGravar }: { pessoaId: string; voltarPara: string; aoFechar: () => void; aoGravar: (feito: string) => void }) {
  const { l, carregar } = useLeitura(() => lerDaSaude(pessoaId), 0, NAO_ABRIU);
  if (l.tipo === 'ok' && l.v.dialogos)
    return (
      <DialogoDoExame
        g={l.v}
        d={l.v.dialogos}
        alvo={null}
        linha={null}
        voltarPara={voltarPara}
        aoFechar={aoFechar}
        aoGravar={(r) => aoGravar(r.feito)}
        aoErro={(e) => {
          if (e.code !== 'PESSOA_MUDOU' && e.code !== 'JA_SAIU' && e.status !== 404) return false;
          toast.error(handleApiError(e, 'Isto mudou depois que você abriu. Confira de novo.'), 9000);
          aoFechar();
          return true;
        }}
      />
    );
  return (
    <Dialogo
      titulo="A data do exame"
      aoFechar={aoFechar}
      voltarPara={voltarPara}
      rodape={
        <Button type="button" variant="outline" onClick={aoFechar}>
          Voltar
        </Button>
      }
    >
      <div className="text-sm">
        {l.tipo === 'lendo' && <SkeletonList rows={2} />}
        {l.tipo === 'erro' && <Falhou msg={l.msg} tentar={carregar} />}
        {l.tipo === 'ok' && <p className="break-words">{l.v.soLe ?? 'Quem anota a data do exame é quem cuida do ponto, em Pessoas › Saúde e segurança.'}</p>}
      </div>
    </Dialogo>
  );
}
