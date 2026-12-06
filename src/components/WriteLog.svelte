<script>
   import { onMount } from 'svelte';

   /**
    * @typedef {import('~/bridge/writeLogRequest.js').WriteLogEntry} WriteLogEntry
    */

   /**
    * @typedef {import('~/bridge/writeLogRequest.js').WriteLogPage} WriteLogPage
    */

   /**
    * @typedef {import('~/bridge/writeLogRequest.js').WriteLogQuery} WriteLogQuery
    */

   /**
    * @typedef {object} WriteLogProps
    * @property {(query: WriteLogQuery) => Promise<WriteLogPage>} read - Reads one page of the write log.
    * @property {(uuid: string) => unknown} openUuid - Opens the document a listed uuid names.
    */

   /** @type {WriteLogProps} The window's collaborators. */
   let { read, openUuid } = $props();

   /**
    * How many entries one read asks for.
    * @type {number}
    */
   const PAGE_LIMIT = 50;

   /** @type {WriteLogEntry[]} The entries read so far, in the order the sidecar returned them. */
   let entries = $state.raw([]);

   /** @type {string | undefined} The cursor of the next page; undefined on the last page. */
   let nextCursor = $state(undefined);

   /** @type {boolean} Whether the first page of the current filters has arrived. */
   let loaded = $state(false);

   /** @type {string | null} The code of the last failed read; null after a read succeeds. */
   let failure = $state(null);

   /** @type {string} The text of the tool filter field. */
   let toolField = $state('');

   /** @type {string} The text of the document filter field. */
   let uuidField = $state('');

   /** @type {{ tool: string, uuid: string }} The filters of the current listing, fixed when Enter is pressed. */
   let filters = {
      tool: '',
      uuid: '',
   };

   /** @type {number} Counts the reads started; a read whose number is no longer the latest is ignored. */
   let readGeneration = 0;

   /**
    * Read a page with the current filters. Without a cursor the page replaces the listing; with one it is appended.
    * A read overtaken by a later one (a filter applied while a page loads) is ignored, so pages of different filters
    * never mix.
    * @param {string} [cursor] - The `nextCursor` of the last page read.
    * @returns {Promise<void>} Resolves once the page is shown or the failure is.
    */
   async function load(cursor) {
      /** @type {number} The number of this read. */
      const generation = ++readGeneration;
      /** @type {WriteLogQuery} The query sent to the sidecar. */
      const query = { limit: PAGE_LIMIT };
      if (filters.tool !== '') {
         query.tool = filters.tool;
      }
      if (filters.uuid !== '') {
         query.uuid = filters.uuid;
      }
      if (cursor !== undefined) {
         query.cursor = cursor;
      }
      /** @type {WriteLogPage} The page read. */
      let page;
      try {
         page = await read(query);
      } catch (error) {
         if (generation === readGeneration) {
            failure = error?.code ?? String(error?.message ?? error);
         }
         return;
      }
      if (generation !== readGeneration) {
         return;
      }
      failure = null;
      entries = cursor === undefined ? page.entries : [...entries, ...page.entries];
      nextCursor = page.nextCursor;
      loaded = true;
   }

   /**
    * Apply the filter fields when Enter is pressed in either one: the listing starts again from the newest entry.
    * @param {KeyboardEvent} event - The key event of a filter field.
    * @returns {void}
    */
   function onFilterKey(event) {
      if (event.key !== 'Enter') {
         return;
      }
      event.preventDefault();
      filters = {
         tool: toolField.trim(),
         uuid: uuidField.trim(),
      };
      entries = [];
      nextCursor = undefined;
      loaded = false;
      void load();
   }

   // Read the first page when the window opens.
   onMount(() => {
      void load();
   });
</script>

<section class="wiretap-write-log">
   <div class="wiretap-write-log__filters">
      <label class="wiretap-write-log__filter">
         <span>{game.i18n.localize('WIRETAP.WriteLog.FilterTool')}</span>
         <input
            type="text"
            bind:value={toolField}
            onkeydown={onFilterKey}
         />
      </label>
      <label class="wiretap-write-log__filter">
         <span>{game.i18n.localize('WIRETAP.WriteLog.FilterDocument')}</span>
         <input
            type="text"
            bind:value={uuidField}
            onkeydown={onFilterKey}
         />
      </label>
   </div>
   {#if failure === 'NOT_CONNECTED'}
      <p class="wiretap-write-log__notice">{game.i18n.localize('WIRETAP.WriteLog.NotConnected')}</p>
   {:else if failure !== null}
      <p class="wiretap-write-log__notice">{game.i18n.format('WIRETAP.WriteLog.Failed', { code: failure })}</p>
   {/if}
   {#if loaded && entries.length === 0}
      <p class="wiretap-write-log__notice">{game.i18n.localize('WIRETAP.WriteLog.Empty')}</p>
   {:else if entries.length > 0}
      <div class="wiretap-write-log__scroll">
         <table class="wiretap-write-log__table">
            <thead>
               <tr>
                  <th>{game.i18n.localize('WIRETAP.WriteLog.Columns.Time')}</th>
                  <th>{game.i18n.localize('WIRETAP.WriteLog.Columns.Tool')}</th>
                  <th>{game.i18n.localize('WIRETAP.WriteLog.Columns.Endpoint')}</th>
                  <th>{game.i18n.localize('WIRETAP.WriteLog.Columns.Code')}</th>
                  <th>{game.i18n.localize('WIRETAP.WriteLog.Columns.Documents')}</th>
                  <th>{game.i18n.localize('WIRETAP.WriteLog.Columns.Paths')}</th>
               </tr>
            </thead>
            <tbody>
               {#each entries as entry, index (index)}
                  <tr>
                     <td><time datetime={entry.time}>{entry.time}</time></td>
                     <td>{entry.tool}</td>
                     <td>{entry.endpoint ?? ''}</td>
                     <td>{entry.code}</td>
                     <td>
                        <div class="wiretap-write-log__list">
                           {#each entry.uuids as uuid, uuidIndex (uuidIndex)}
                              <button
                                 type="button"
                                 class="wiretap-write-log__link"
                                 onclick={() => openUuid(uuid)}
                              >
                                 {uuid}
                              </button>
                           {/each}
                           {#if entry.uuidCount > entry.uuids.length}
                              <span>+{entry.uuidCount - entry.uuids.length}</span>
                           {/if}
                        </div>
                     </td>
                     <td>
                        <div class="wiretap-write-log__list">
                           {#each entry.paths as path, pathIndex (pathIndex)}
                              <code>{path}</code>
                           {/each}
                           {#if entry.pathCount > entry.paths.length}
                              <span>+{entry.pathCount - entry.paths.length}</span>
                           {/if}
                        </div>
                     </td>
                  </tr>
               {/each}
            </tbody>
         </table>
      </div>
   {/if}
   {#if nextCursor !== undefined}
      <button
         type="button"
         class="wiretap-write-log__more"
         onclick={() => load(nextCursor)}
      >
         {game.i18n.localize('WIRETAP.WriteLog.LoadMore')}
      </button>
   {/if}
</section>

<style lang="scss">
   .wiretap-write-log {
      display: flex;
      flex-direction: column;
      gap: $wiretap-padding;
      height: 100%;
      padding: $wiretap-padding;

      &__filters {
         display: flex;
         gap: $wiretap-padding;
      }

      &__filter {
         display: flex;
         flex: 1;
         align-items: center;
         gap: 4px;
      }

      &__notice {
         margin: 0;
      }

      &__scroll {
         flex: 1;
         overflow: auto;
      }

      &__table {
         width: 100%;
         border-collapse: collapse;

         th,
         td {
            padding: 2px 4px;
            text-align: left;
            vertical-align: top;
            overflow-wrap: anywhere;
         }
      }

      &__list {
         display: flex;
         flex-direction: column;
         align-items: flex-start;
         gap: 2px;
      }

      &__link {
         display: inline;
         width: auto;
         height: auto;
         padding: 0;
         border: none;
         background: none;
         color: var(--color-text-hyperlink);
         font: inherit;
         line-height: inherit;
         text-align: left;
         text-decoration: underline;
         cursor: pointer;
      }

      &__more {
         align-self: center;
      }
   }
</style>
