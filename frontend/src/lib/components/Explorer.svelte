<script lang="ts">
  import { onMount } from 'svelte';
  import {
    File, Folder, ChevronRight, ChevronDown, Edit, Trash2,
    FileText, FolderPlus, MoreVertical, RefreshCw, Menu, X
  } from '@lucide/svelte';
  import { useSocket } from '$lib/util/socket';

  // ✅ Import icons from assets (only js, ts, py, cpp + default)
  import jsIcon from '$lib/assets/icons/js.png';
  import tsIcon from '$lib/assets/icons/ts.png';
  import pyIcon from '$lib/assets/icons/python.png';
  import cppIcon from '$lib/assets/icons/cpp.png';
  import defaultIcon from '$lib/assets/icons/default.png';

  /* --------------------------------------------------------------- */
  /* Types                                                           */
  /* --------------------------------------------------------------- */
  interface FileItem {
    name: string;
    type: 'dir' | 'file';
    expanded: boolean;
    path: string;
    isEditing?: boolean;
    editingName?: string;
    children?: FileItem[];
    level?: number;
    isLoaded?: boolean;
    isSelected?: boolean;
  }

  /* --------------------------------------------------------------- */
  /* Socket + top-level state                                        */
  /* --------------------------------------------------------------- */
  const socket = useSocket('/fs');

  let files: FileItem[] = $state([]);
  let showCreateMenu = $state(false);
  let createFileName = $state('');
  let createFileType: 'file' | 'folder' = $state('file');
  let isCreating = $state(false);
  let contextMenuFile: FileItem | null = $state(null);
  let showContextMenu = $state(false);
  let contextMenuPosition = $state({ x: 0, y: 0 });
  let isLoading = $state(false);

  /* ------ responsive ------ */
  let isMobileMenuOpen = $state(false);
  let screenSize: 'mobile' | 'tablet' | 'desktop' = $state('desktop');
  let explorerElement: HTMLElement;

  /* ------ auto-refresh ------ */
  let isAutoRefreshEnabled = $state(true);
  let refreshInterval: number | null = null;
  let lastRefreshTime = $state(0);

  /* ------ keyboard delete support ------ */
  let selectedFile: FileItem | null = $state(null);

  /* --------------------------------------------------------------- */
  /* remember which folders are open                                 */
  /* --------------------------------------------------------------- */
  const expandedPaths: Set<string> = new Set();
  function rememberExpand(path: string, expanded: boolean) {
    expanded ? expandedPaths.add(path) : expandedPaths.delete(path);
  }

  /* --------------------------------------------------------------- */
  /* File selection function                                         */
  /* --------------------------------------------------------------- */
  function selectFile(file: FileItem) {
    // Clear previous selection
    const walk = (nodes: FileItem[]) => {
      nodes.forEach(n => {
        n.isSelected = false;
        if (n.children) walk(n.children);
      });
    };
    walk(files);
    
    // Set new selection (invisible)
    file.isSelected = true;
    selectedFile = file;
    files = [...files];
  }

  /* --------------------------------------------------------------- */
  /* Global keyboard handler                                         */
  /* --------------------------------------------------------------- */
  function handleGlobalKeyDown(e: KeyboardEvent) {
    if (e.key === 'Delete' && selectedFile && !isCreating && !selectedFile.isEditing) {
      e.preventDefault();
      handleDelete(selectedFile);
    }
  }

  /* --------------------------------------------------------------- */
  /* Lifecycle                                                       */
  /* --------------------------------------------------------------- */
  onMount(() => {
    updateScreenSize();
    window.addEventListener('resize', updateScreenSize);
    loadRootDirectory();

    if (isAutoRefreshEnabled) startAutoRefresh();
    window.addEventListener('focus', handleWindowFocus);
    window.addEventListener('keydown', handleGlobalKeyDown);

    /* ---------------- socket listeners ---------------- */
    socket?.on('dir', handleDir);
    socket?.on('file', ({ rel, content }) => {
      if (screenSize === 'mobile') isMobileMenuOpen = false;
      window.dispatchEvent(new CustomEvent('file-selected', { detail: { path: rel, content } }));
    });

    socket?.on('fileCreated', ({ success }) => success && afterMutation());
    socket?.on('folderCreated', ({ success }) => success && afterMutation());
    
    socket?.on('fileDeleted', ({ rel, success, error }) => {
      console.log('File deletion response:', { rel, success, error });
      if (success) {
        expandedPaths.delete(rel);
        afterMutation();
      } else {
        console.error('Failed to delete file:', rel, error);
        if (error?.includes('EBUSY')) {
          alert(`Cannot delete file: It's currently being used. Please close any applications using this file and try again.`);
        } else {
          alert(`Failed to delete file: ${error || 'Unknown error'}`);
        }
      }
    });

    socket?.on('folderDeleted', ({ rel, success, error }) => {
      console.log('Folder deletion response:', { rel, success, error });
      if (success) {
        expandedPaths.delete(rel);
        afterMutation();
      } else {
        console.error('Failed to delete folder:', rel, error);
        if (error?.includes('EBUSY')) {
          alert(`Cannot delete folder: It's currently being used by another program. Please close any applications using this folder and try again.`);
        } else {
          alert(`Failed to delete folder: ${error || 'Unknown error'}`);
        }
      }
    });

    socket?.on('fileRenamed', ({ oldPath, newPath, success }) => {
      if (success) {
        expandedPaths.delete(oldPath);
        expandedPaths.add(newPath);
        afterMutation();
      }
    });

    socket?.on('fs-change', () => refreshRootDirectory());
    socket?.on('connect', refreshRootDirectory);

    /* ---- click outside for context-menu / mobile menu ---- */
    const handleOutside = (e: MouseEvent) => {
      const t = e.target as HTMLElement;
      if (showContextMenu && !t.closest('.context-menu')) {
        showContextMenu = false;
        contextMenuFile = null;
      }
      if (isMobileMenuOpen && !t.closest('.mobile-explorer') && !t.closest('.mobile-menu-trigger')) {
        isMobileMenuOpen = false;
      }
    };
    document.addEventListener('click', handleOutside);

    /* cleanup */
    return () => {
      socket?.off();
      document.removeEventListener('click', handleOutside);
      window.removeEventListener('resize', updateScreenSize);
      window.removeEventListener('focus', handleWindowFocus);
      window.removeEventListener('keydown', handleGlobalKeyDown);
      stopAutoRefresh();
    };
  });

  /* --------------------------------------------------------------- */
  /* Socket handlers                                                 */
  /* --------------------------------------------------------------- */
  function handleDir({ relPath, items }: { relPath: string; items: any[] }) {
    if (relPath === '.' || relPath === '') {
      files = items.map((it) => ({
        name: it.name,
        type: it.isDirectory ? 'dir' : 'file',
        expanded: expandedPaths.has(it.name),
        path: it.name,
        children: it.isDirectory ? [] : undefined,
        level: 0,
        isLoaded: false,
        isSelected: false
      }));

      files.forEach((f) => {
        if (f.type === 'dir' && f.expanded) socket?.emit('readDir', f.path);
      });

      isLoading = false;
      lastRefreshTime = Date.now();
      return;
    }

    updateFolderChildren(relPath, items);
  }

  /* --------------------------------------------------------------- */
  /* Auto-refresh helpers                                            */
  /* --------------------------------------------------------------- */
  function startAutoRefresh() {
    if (refreshInterval) clearInterval(refreshInterval);
    refreshInterval = setInterval(() => {
      if (isAutoRefreshEnabled && !isLoading) refreshRootDirectory();
    }, 5_000);
  }
  function stopAutoRefresh() {
    if (refreshInterval) { clearInterval(refreshInterval); refreshInterval = null; }
  }
  function toggleAutoRefresh() {
    isAutoRefreshEnabled = !isAutoRefreshEnabled;
    isAutoRefreshEnabled ? startAutoRefresh() : stopAutoRefresh();
  }
  function handleWindowFocus() { refreshRootDirectory(); }

  /* --------------------------------------------------------------- */
  /* UI helpers                                                      */
  /* --------------------------------------------------------------- */
  function updateScreenSize() {
    const w = window.innerWidth;
    screenSize = w < 768 ? 'mobile' : w < 1_024 ? 'tablet' : 'desktop';
  }
  function toggleMobileMenu() { isMobileMenuOpen = !isMobileMenuOpen; }
  function getFileExtension(name: string) {
    const ext = (name.split('.').pop() ?? '').toLowerCase();
    return ext.length > 4 ? ext.slice(0, 4) + '...' : ext;
  }

  /* --------------------------------------------------------------- */
  /* Core FS actions                                                 */
  /* --------------------------------------------------------------- */
  function loadRootDirectory() {
    isLoading = true;
    socket?.emit('readDir', '.');
  }
  function refreshRootDirectory() { loadRootDirectory(); }
  function afterMutation() {
    showCreateMenu = false;
    isCreating = false;
    createFileName = '';
    selectedFile = null;
    refreshRootDirectory();
  }

  /* --------------------------------------------------------------- */
  /* Folder logic                                                    */
  /* --------------------------------------------------------------- */
  function toggleFolder(file: FileItem, e?: MouseEvent) {
    e?.stopPropagation();
    if (file.type !== 'dir') return;

    file.expanded = !file.expanded;
    rememberExpand(file.path, file.expanded);

    if (file.expanded && !file.isLoaded) socket?.emit('readDir', file.path);
    files = [...files];
  }

  function updateFolderChildren(folderPath: string, items: any[]) {
    const walk = (nodes: FileItem[]): boolean => {
      for (const n of nodes) {
        if (n.type === 'dir' && n.path === folderPath) {
          n.children = items.map((it) => ({
            name: it.name,
            type: it.isDirectory ? 'dir' : 'file',
            expanded: expandedPaths.has(`${folderPath}/${it.name}`),
            path: `${folderPath}/${it.name}`,
            level: (n.level ?? 0) + 1,
            children: it.isDirectory ? [] : undefined,
            isLoaded: false,
            isSelected: false
          }));

          n.children!.forEach((c) => {
            if (c.type === 'dir' && c.expanded) socket?.emit('readDir', c.path);
          });

          n.isLoaded = true;
          files = [...files];
          return true;
        }
        if (n.children && walk(n.children)) return true;
      }
      return false;
    };
    walk(files);
  }

  /* --------------------------------------------------------------- */
  /* Item click with selection support                               */
  /* --------------------------------------------------------------- */
  function handleItemClick(f: FileItem) {
    if (f.isEditing) return;
    
    selectFile(f);
    
    if (f.type === 'dir') toggleFolder(f);
    else socket?.emit('readFile', f.path);
  }

  function handleItemKeyDown(e: KeyboardEvent, f: FileItem) {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      handleItemClick(f);
    } else if (e.key === 'Delete') {
      e.preventDefault();
      selectFile(f);
      handleDelete(f);
    }
  }

  /* --------------------------------------------------------------- */
  /* Context menu & more-options                                     */
  /* --------------------------------------------------------------- */
  function handleRightClick(e: MouseEvent, f: FileItem) {
    e.preventDefault();
    e.stopPropagation();

    selectFile(f);
    contextMenuFile = f;

    const menuW = 160;
    const menuH = 80;
    let x = e.clientX;
    let y = e.clientY;

    if (x + menuW > window.innerWidth) x = window.innerWidth - menuW - 10;
    if (y + menuH > window.innerHeight) y = y - menuH;

    contextMenuPosition = { x, y };
    showContextMenu = true;
  }

  function handleMoreOptionsClick(e: MouseEvent, f: FileItem) {
    e.stopPropagation();
    
    selectFile(f);
    contextMenuFile = f;

    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    let x = rect.right;
    let y = rect.top;

    if (screenSize !== 'desktop') {
      x = Math.min(x, window.innerWidth - 170);
      y = Math.min(y, window.innerHeight - 100);
    }
    contextMenuPosition = { x, y };
    showContextMenu = true;
  }

  /* --------------------------------------------------------------- */
  /* Create / rename / delete                                        */
  /* --------------------------------------------------------------- */
  let createTarget: FileItem | null = $state(null);

  function startCreating(t: 'file' | 'folder', target: FileItem | null = null) {
    createFileType = t;
    createTarget = target;
    showCreateMenu = true;
    isCreating = true;
    createFileName = t === 'file' ? 'new-file.js' : 'new-folder';

    setTimeout(() => {
      const input = document.getElementById('create-input') as HTMLInputElement;
      input?.focus();
      input?.select();
    }, 50);
  }

  function handleCreateFile() {
    if (!createFileName.trim()) return;

    const rel = createTarget ? `${createTarget.path}/${createFileName}` : createFileName;

    if (createFileType === 'file') {
      socket?.emit('createFile', { rel, content: '' });
    } else {
      socket?.emit('createFolder', { rel });
    }
    createTarget = null;
  }

  function cancelCreate() {
    showCreateMenu = false;
    isCreating = false;
    createFileName = '';
    createTarget = null;
  }

  function startRename(f: FileItem) {
    f.isEditing = true;
    f.editingName = f.name;
    files = [...files];
    showContextMenu = false;

    setTimeout(() => {
      const input = document.getElementById(`rename-${f.name}`) as HTMLInputElement;
      input?.focus();
      input?.select();
    }, 50);
  }

  function handleRename(f: FileItem) {
    if (!f.editingName?.trim() || f.editingName === f.name) {
      cancelRename(f);
      return;
    }

    const dir = f.path.includes('/') ? f.path.split('/').slice(0, -1).join('/') : '';
    const newP = dir ? `${dir}/${f.editingName}` : f.editingName;

    socket?.emit('renameFile', { oldPath: f.path, newPath: newP });
    f.isEditing = false;
    files = [...files];
  }

  function cancelRename(f: FileItem) { 
    f.isEditing = false; 
    f.editingName = ''; 
    files = [...files]; 
  }

  function handleDelete(f: FileItem) {
    const confirmMessage = f.type === 'dir' 
      ? `Are you sure you want to delete the folder "${f.name}" and all its contents? This cannot be undone.`
      : `Are you sure you want to delete the file "${f.name}"? This cannot be undone.`;
      
    if (confirm(confirmMessage)) {
      console.log(`Deleting ${f.type}: ${f.path}`);
      
      if (f.type === 'dir') {
        socket?.emit('deleteFolder', f.path);
      } else {
        socket?.emit('deleteFile', f.path);
      }
      
      if (selectedFile === f) {
        selectedFile = null;
      }
    }
    showContextMenu = false;
  }

  function handleKeyDown(e: KeyboardEvent, f?: FileItem) {
    if (e.key === 'Enter') {
      if (isCreating) handleCreateFile();
      else if (f?.isEditing) handleRename(f);
    } else if (e.key === 'Escape') {
      if (isCreating) cancelCreate();
      else if (f?.isEditing) cancelRename(f);
    }
  }

  function handleContextRename() { contextMenuFile && startRename(contextMenuFile); }
  function handleContextDelete() { contextMenuFile && handleDelete(contextMenuFile); }
  function handleContextNewFile() {
    if (contextMenuFile && contextMenuFile.type === 'dir') {
      startCreating('file', contextMenuFile);
      showContextMenu = false;
    }
  }
  function handleContextNewFolder() {
    if (contextMenuFile && contextMenuFile.type === 'dir') {
      startCreating('folder', contextMenuFile);
      showContextMenu = false;
    }
  }

  /* --------------------------------------------------------------- */
  /* Tree flattening for display                                     */
  /* --------------------------------------------------------------- */
  function flattenTree(nodes: FileItem[]): FileItem[] {
    const res: FileItem[] = [];
    const walk = (arr: FileItem[]) => {
      for (const n of arr) {
        res.push(n);
        if (n.type === 'dir' && n.expanded && n.children) walk(n.children);
      }
    };
    walk(nodes);
    return res;
  }
  const flatFiles = $derived(() => flattenTree(files));

  function getFileIcon(filename: string): string {
    const ext = (filename.split('.').pop() ?? '').toLowerCase();
    
    const iconMap: Record<string, string> = {
      'js': jsIcon,
      'ts': tsIcon,
      'py': pyIcon,
      'cpp': cppIcon,
      'jsx': jsIcon,
      'tsx': tsIcon,
      'pyw': pyIcon,
      'cxx': cppIcon,
      'cc': cppIcon,
      'default': defaultIcon
    };
    
    return iconMap[ext] || defaultIcon;
  }
</script>

<!-- Mobile Menu Trigger -->
{#if screenSize === 'mobile'}
  <button
    type="button"
    class="mobile-menu-trigger fixed top-4 left-4 z-40 bg-gray-800 text-white p-2 rounded-md shadow-lg md:hidden"
    on:click={toggleMobileMenu}
    aria-label="Toggle file explorer"
  >
    {#if isMobileMenuOpen}
      <X size={20} />
    {:else}
      <Menu size={20} />
    {/if}
  </button>
{/if}

<div
  bind:this={explorerElement}
  class="explorer-container"
  class:mobile={screenSize === 'mobile'}
  class:tablet={screenSize === 'tablet'}
  class:desktop={screenSize === 'desktop'}
  class:mobile-open={isMobileMenuOpen}
>
  {#if screenSize === 'mobile' && isMobileMenuOpen}
    <div class="mobile-backdrop fixed inset-0 bg-black bg-opacity-50 z-30" on:click={() => (isMobileMenuOpen = false)}></div>
  {/if}

  <div class="mobile-explorer explorer-panel bg-gray-850 border-r border-gray-700 h-full flex flex-col relative z-40">
    <!-- Header -->
    <div class="explorer-header p-3 border-b border-gray-700">
      <div class="flex items-center justify-between mb-2">
        <div class="flex items-center space-x-2">
          {#if screenSize === 'mobile'}
            <button
              type="button"
              class="text-gray-400 hover:text-gray-200 p-1 rounded md:hidden"
              on:click={() => (isMobileMenuOpen = false)}
              aria-label="Close explorer"
            >
              <X size={16} />
            </button>
          {/if}
        <h3 class="text-sm font-semibold text-gray-200">Explorer</h3>
        </div>

        <div class="flex items-center space-x-1">
          <button
            type="button"
            class="action-button text-gray-400 hover:text-gray-200 p-1 rounded text-xs hover:bg-gray-700"
            title="New File"
            on:click={() => startCreating('file')}
          >
            <FileText size={14} />
          </button>
          <button
            type="button"
            class="action-button text-gray-400 hover:text-gray-200 p-1 rounded text-xs hover:bg-gray-700"
            title="New Folder"
            on:click={() => startCreating('folder')}
          >
            <FolderPlus size={14} />
          </button>
          <button
            type="button"
            class="action-button text-gray-400 hover:text-gray-200 p-1 rounded text-xs hover:bg-gray-700 transition-transform duration-200"
            class:animate-spin={isLoading}
            title="Force Refresh"
            on:click={() => { stopAutoRefresh(); refreshRootDirectory(); if (isAutoRefreshEnabled) setTimeout(startAutoRefresh, 1_000); }}
          >
            <RefreshCw size={14} />
          </button>
          <button
            type="button"
            class="action-button p-1 rounded text-xs hover:bg-gray-700 transition-colors"
            class:text-green-400={isAutoRefreshEnabled}
            class:text-gray-400={!isAutoRefreshEnabled}
            title={isAutoRefreshEnabled ? 'Auto-refresh ON' : 'Auto-refresh OFF'}
            on:click={toggleAutoRefresh}
          >
            ⟳
          </button>
        </div>
      </div>

      <div class="flex items-center space-x-1 min-w-0">
        <button
          type="button"
          class="breadcrumb-button text-xs text-gray-400 hover:text-gray-200 truncate flex-1 text-left min-w-0"
          title="Workspace"
        >
          📁 <span class="truncate">workspace</span>
        </button>
      </div>

      {#if isLoading}
        <div class="mt-2 text-xs text-gray-400 flex items-center">
          <div class="animate-spin mr-2">⟳</div>
          Loading...
        </div>
      {/if}

      <!-- ✅ UPDATED: Status display shows selection invisibly -->
      <div class="mt-2 flex items-center justify-between text-xs">
        <div class="text-gray-500">
          {files.length} items
          {#if selectedFile}
            <span class="text-blue-400 ml-1">• {selectedFile.name} selected</span>
          {/if}
        </div>
        <div class="flex items-center space-x-2">
          {#if isAutoRefreshEnabled}
            <span class="text-green-400" title="Auto-refresh enabled">●</span>
          {/if}
          <span class="text-gray-500" title="Last updated">{new Date(lastRefreshTime).toLocaleTimeString()}</span>
        </div>
      </div>

      <!-- ✅ Keyboard help when file is selected -->
      {#if selectedFile}
        <div class="mt-1 text-xs text-gray-500 italic">
          Press Delete key to remove selected item
        </div>
      {/if}
    </div>

    <!-- File list -->
    <div class="explorer-content flex-1 overflow-y-auto">
      <div class="file-list p-2 space-y-1">
        {#if showCreateMenu}
          <div class="create-item flex items-center py-2 px-2 mb-2 bg-gray-700 rounded">
            {#if createFileType === 'folder'}
              <Folder size={14} class="text-blue-400 mr-2 flex-shrink-0" />
            {:else}
              <File size={14} class="text-gray-400 mr-2 flex-shrink-0" />
            {/if}
            <input
              id="create-input"
              type="text"
              bind:value={createFileName}
              on:keydown={handleKeyDown}
              on:blur={handleCreateFile}
              class="flex-1 bg-transparent text-gray-200 text-sm outline-none border-b border-blue-400 min-w-0"
              placeholder={createFileType === 'file' ? 'filename.ext' : 'folder-name'}
            />
          </div>
        {/if}

        {#each flatFiles() as file}
          <!-- ✅ UPDATED: Completely invisible selection - no visual indicators -->
          <div
            class="file-item w-full flex items-center py-2 hover:bg-gray-700 cursor-pointer text-sm rounded transition-colors group text-left min-w-0 bg-transparent"
            style="padding-left: {(file.level || 0) * 16 + 8}px"
            on:click={() => handleItemClick(file)}
            on:keydown={(e) => handleItemKeyDown(e, file)}
            on:contextmenu={(e) => handleRightClick(e, file)}
            role="button"
            tabindex="0"
            aria-label="{file.type === 'dir' ? 'Folder' : 'File'}: {file.name}"
            title={file.name}
          >
            {#if file.type === 'dir'}
              <div class="w-4 h-4 flex items-center justify-center mr-2 flex-shrink-0 bg-transparent">
                {#if file.expanded}
                  <ChevronDown size={12} class="text-gray-400" />
                {:else}
                  <ChevronRight size={12} class="text-gray-400" />
                {/if}
              </div>
              <Folder size={16} class="text-blue-400 mr-2 flex-shrink-0 bg-transparent" />
            {:else}
              <div class="w-4 h-4 mr-2 flex-shrink-0 bg-transparent"></div>
              <img src={getFileIcon(file.name)} alt="File icon" class="w-4 h-4 object-contain mr-2 flex-shrink-0 bg-transparent" />
            {/if}

            {#if file.isEditing}
              <input
                id={`rename-${file.name}`}
                type="text"
                bind:value={file.editingName}
                on:keydown={(e) => handleKeyDown(e, file)}
                on:blur={() => handleRename(file)}
                class="flex-1 bg-transparent text-gray-200 text-sm outline-none border-b border-blue-400 min-w-0"
                on:click|stopPropagation
              />
            {:else}
              <div class="flex-1 min-w-0 flex items-center justify-between bg-transparent">
                <!-- ✅ UPDATED: No visual change for selected files -->
                <span class="text-gray-200 truncate flex-1 pr-2 bg-transparent">
                  {file.name}
                </span>

                <div class="flex items-center space-x-1 flex-shrink-0 bg-transparent">
                  {#if file.type === 'file'}
                    <span class="file-extension text-xs text-gray-500 hidden sm:inline bg-transparent">
                      {getFileExtension(file.name)}
                    </span>
                  {/if}

                  <button
                    type="button"
                    class="more-options opacity-0 group-hover:opacity-100 p-1 hover:bg-gray-600 rounded transition-opacity flex-shrink-0 bg-transparent"
                    class:opacity-100={file.isSelected}
                    on:click={(e) => handleMoreOptionsClick(e, file)}
                    title="More options"
                  >
                    <MoreVertical size={12} class="text-gray-400" />
                  </button>
                </div>
              </div>
            {/if}
          </div>
        {/each}

        {#if files.length === 0 && !showCreateMenu && !isLoading}
          <div class="empty-state text-sm text-gray-400 p-4 text-center">
            <Folder size={32} class="mx-auto mb-3 text-gray-600" />
            <p class="mb-2">No files found</p>
            <button
              type="button"
              class="text-blue-400 hover:text-blue-300 text-xs underline transition-colors"
              on:click={() => startCreating('file')}
            >
              Create your first file
            </button>
          </div>
        {/if}
      </div>
    </div>
  </div>
</div>

{#if showContextMenu && contextMenuFile}
  <div
    class="context-menu fixed bg-gray-800 border border-gray-600 rounded shadow-xl py-1 z-50 min-w-40"
    style="left: {contextMenuPosition.x}px; top: {contextMenuPosition.y}px;"
    on:click|stopPropagation
  >
    {#if contextMenuFile.type === 'dir'}
      <button
        type="button"
        class="w-full text-left px-3 py-2 text-sm text-gray-200 hover:bg-gray-700 flex items-center transition-colors"
        on:click={handleContextNewFile}
      >
        <FileText size={14} class="mr-3" />
        New File
      </button>
      <button
        type="button"
        class="w-full text-left px-3 py-2 text-sm text-gray-200 hover:bg-gray-700 flex items-center transition-colors"
        on:click={handleContextNewFolder}
      >
        <FolderPlus size={14} class="mr-3" />
        New Folder
      </button>
    {/if}
    <button
      type="button"
      class="w-full text-left px-3 py-2 text-sm text-gray-200 hover:bg-gray-700 flex items-center transition-colors"
      on:click={handleContextRename}
    >
      <Edit size={14} class="mr-3" />
      Rename
    </button>
    <button
      type="button"
      class="w-full text-left px-3 py-2 text-sm text-red-400 hover:bg-gray-700 flex items-center transition-colors"
      on:click={handleContextDelete}
    >
      <Trash2 size={14} class="mr-3" />
      Delete
    </button>
  </div>
{/if}

<style>
  .explorer-container { position: relative; height: 100%; }
  .explorer-container.desktop .explorer-panel { width: 16rem; }
  .explorer-container.tablet .explorer-panel { width: 14rem; }
  .explorer-container.mobile .explorer-panel {
    position: fixed; top: 0; left: 0; width: 85vw; max-width: 20rem;
    height: 100vh; transform: translateX(-100%);
    transition: transform 0.3s ease-in-out; z-index: 40;
  }
  .explorer-container.mobile.mobile-open .explorer-panel { transform: translateX(0); }
  .mobile-backdrop { backdrop-filter: blur(2px); }

  .explorer-content::-webkit-scrollbar { width: 6px; }
  .explorer-content::-webkit-scrollbar-track { background: transparent; }
  .explorer-content::-webkit-scrollbar-thumb { background: #4b5563; border-radius: 3px; }
  .explorer-content::-webkit-scrollbar-thumb:hover { background: #6b7280; }

  .file-item, .action-button, .context-menu button { transition: all 0.15s ease-in-out; }
  .file-item:focus, .action-button:focus, .breadcrumb-button:focus {
    outline: 2px solid #3b82f6; outline-offset: 2px;
  }

  /* ✅ UPDATED: Zero visual selection indicators */
  .file-item {
    background-color: transparent !important;
  }

  .file-item:hover {
    background-color: rgba(55, 65, 81, 0.3) !important;
  }

  /* ✅ All elements stay transparent always */
  .file-item *, 
  .file-item img, 
  .file-item svg, 
  .file-item div, 
  .file-item span {
    background-color: transparent !important;
  }

  @media (max-width: 768px) {
    .file-item { padding: 0.75rem 0.5rem; }
    .more-options { opacity: 1; padding: 0.5rem; }
  }
</style>
