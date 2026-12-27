import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { AuthUser } from '../../auth/auth-user';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { AuditoriaService } from '../auditoria/auditoria.service';
import { exigirCorpoVazio } from '../conta-do-dia/acesso-da-conta';
import { mimeDoPapel, nomeDoArquivoDoPapel, sha256, type MimeDoPapel } from '../vencimentos/arquivo-do-papel';
import { minuscula } from './frases-da-saude';
import { naPessoa, quemTrabalha, type Anotado } from './gravacao-na-pessoa';
import { PALAVRAS_DO_TREINO } from './regras-da-saude';
import { anotar, conflito, exigirDisponivel, exigirQueGrave, idDaPessoa, linhas, naoAchei, quemFaz, recusa } from './saude-trabalho.comum';
import type { EntregaLida, PessoaLida, TreinoLido } from './saude-trabalho.leitura';
import { abrirPessoa } from './saude-trabalho.service';

// A FOTO DO PAPEL ASSINADO: a lista de um treino ou o recibo de uma entrega. No ajuste "assina no papel, com foto", é ela que confirma. No
// ajuste "no celular dela", quem confirma é a pessoa, e a foto da lista só acompanha o treino. O papel do exame não tem onde entrar.

const naoAcheiALinha = () => naoAchei('Esta anotação não está mais aqui. Abra de novo.', 'ANOTACAO_NAO_ENCONTRADA');
const naoAcheiAFoto = () => naoAchei('Esta foto não está mais aqui. Abra de novo.', 'FOTO_NAO_ENCONTRADA');

/** "treino do moedor" · "entrega de luva de aço". */
const doQue = (l: TreinoLido | EntregaLida): string => ('treino' in l ? `treino ${PALAVRAS_DO_TREINO[l.treino].de}` : `entrega de ${minuscula(l.peca)}`);
const asLinhas = (x: PessoaLida, que: string): ReadonlyArray<TreinoLido | EntregaLida> => (que === 'treino' ? x.treinos : que === 'entrega' ? x.entregas : []);

@Injectable()
export class SaudeTrabalhoPapelService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
  ) {}

  async guardar(
    u: AuthUser, unidade: string | null, pessoa: string, que: string, linha: string, corpo: unknown, arquivo: { buffer?: Buffer } | undefined, agora = new Date(),
  ): Promise<Anotado> {
    exigirDisponivel();
    exigirQueGrave(u);
    exigirCorpoVazio(corpo);
    const bytes = arquivo?.buffer;
    if (!bytes?.length) throw recusa('Escolha a foto do papel assinado.', 'ARQUIVO_FALTA');
    const mime = mimeDoPapel(bytes);
    if (!mime) throw recusa('Mande uma foto (JPG, PNG ou WebP) ou um PDF.', 'ARQUIVO_INVALIDO');
    const conferencia = sha256(bytes);
    return naPessoa(this.db, u, unidade, pessoa, agora, async (tx, a, id) => {
      const x = quemTrabalha(a);
      const l = asLinhas(x, que).find((y) => y.id === String(linha).toLowerCase());
      if (!l) throw naoAcheiALinha();
      const anotacao = `${que}/${l.id}`;
      if (l.papel) {
        const [ja] = linhas(await tx.execute(sql`select arquivo_sha256 from sst_papel where id = ${l.papel}::uuid and tenant_id = ${u.tenantId}::uuid`));
        if (ja?.arquivo_sha256 === conferencia) return { feito: 'A foto já estava guardada.', repetido: true, anotacao };
        throw conflito('Já há uma foto deste papel. Se ela está errada, desfaça e anote de novo.', 'FOTO_JA_GUARDADA');
      }
      if ('como' in l && l.como === 'leitura') throw conflito(`O texto do extintor quem confirma é ${x.p.nome}, no celular.`, 'CONFIRMA_NO_CELULAR');
      const noPapel = a.e.ajustes.confirma === 'papel';
      if (que === 'entrega' && !noPapel) throw conflito(`Quem confirma que recebeu é ${x.p.nome}, no celular.`, 'CONFIRMA_NO_CELULAR');
      const quem = quemFaz(u);
      await tx.execute(sql`
        insert into sst_papel (tenant_id, treino_id, entrega_id, arquivo, arquivo_mime, arquivo_bytes, arquivo_sha256, enviado_por, enviado_por_nome)
        values (${u.tenantId}::uuid, ${que === 'treino' ? l.id : null}::uuid, ${que === 'entrega' ? l.id : null}::uuid, ${bytes}, ${mime}, ${bytes.length}, ${conferencia}, ${quem.id}::uuid, ${quem.nome})`);
      const confirma = noPapel && !l.confirmadoEm;
      if (confirma)
        await tx.execute(sql`
          update ${sql.identifier(que === 'treino' ? 'sst_treino' : 'sst_entrega')} set confirmado_em = clock_timestamp(), confirmado_como = 'papel'
           where id = ${l.id}::uuid and tenant_id = ${u.tenantId}::uuid and confirmado_em is null and desfeito_em is null`);
      await anotar(this.auditoria, tx, u, 'papel', { pessoa: x.p.nome, papel: doQue(l), dia: l.dia }, { colaboradorId: id, unidadeId: x.loja.id });
      return { feito: confirma ? 'Foto guardada. Está confirmado.' : 'Foto guardada.', anotacao };
    });
  }

  /** A foto guardada, para quem abre a gaveta da pessoa. */
  async ver(u: AuthUser, unidade: string | null, pessoa: string, papel: string, agora = new Date()): Promise<{ bytes: Buffer; mime: MimeDoPapel; nome: string }> {
    exigirDisponivel();
    const { x } = await abrirPessoa(this.db, u, unidade, idDaPessoa(pessoa), agora);
    const foto = String(papel).toLowerCase();
    const l = x && [...x.treinos, ...x.entregas].find((y) => y.papel === foto);
    if (!l) throw naoAcheiAFoto();
    const [g] = linhas(await this.db.execute(sql`select arquivo, arquivo_mime from sst_papel where id = ${foto}::uuid and tenant_id = ${u.tenantId}::uuid`));
    if (!g) throw naoAcheiAFoto();
    return { bytes: g.arquivo, mime: g.arquivo_mime, nome: nomeDoArquivoDoPapel(`${doQue(l)} ${l.dia}`, g.arquivo_mime) };
  }
}
