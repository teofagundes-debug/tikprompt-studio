# Imagem pronta

1. Crie um bucket Cloudflare R2 **Standard**, dedicado à galeria. Mantenha o acesso público desativado.
2. Gere credenciais R2 com permissão de leitura e escrita de objetos, restritas a esse bucket.
3. Configure `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` e `R2_READY_IMAGES_BUCKET` no serviço do Render. Não coloque as chaves no Git. Sem essas variáveis, o envio fica desativado.
4. Aplique as migrações com `pnpm prisma:deploy` (já incluído no build do Render) e publique.

Em instalações antigas que não executam migrações no deploy, o primeiro acesso autorizado à galeria também prepara suas tabelas. Antes de ativar `prisma migrate deploy` em um banco assim, confira o histórico: se a estrutura correspondente já existe e está completa, reconcilie a migração `20261219120000_add_ready_images` com `prisma migrate resolve --applied 20261219120000_add_ready_images`.

Valide com um produto de teste: envie uma imagem, baixe duas cópias, reabra a galeria e confirme que o arquivo continua disponível. Troque a imagem, confirme a nova versão, e teste a exclusão. O acesso ao endereço da imagem sem autenticação ou em outra conta deve falhar.

- Até 7 por produto, 256 MiB armazenados por conta e 8 GiB no total.
- Entrada: JPG, PNG ou WebP estático, de até 5 MiB. A cópia reutilizável armazenada é JPEG de até 1 MiB, com lado maior de até 1920 pixels. O download não modifica a galeria.
- Arquivos substituídos ou removidos ficam em uma fila persistente para exclusão no R2; as operações de envio e exclusão processam um lote da fila. A remoção de um produto/loja também enfileira os arquivos correspondentes.
- O teto de armazenamento não é um teto de gastos: monitore as operações e o armazenamento total da conta R2. O recurso não muda o plano do Render.
