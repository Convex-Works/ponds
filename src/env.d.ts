/// <reference types="@webgpu/types" />

// svelte-check resolves real .svelte files with their prop types; this only
// stops plain .ts imports of components from being reported as untyped.
declare module '*.svelte' {
  import type { Component } from 'svelte';
  const component: Component<any>;
  export default component;
}

interface FileSystemHandle {
  queryPermission(options?: { mode: 'read' | 'readwrite' }): Promise<PermissionState>;
  requestPermission(options?: { mode: 'read' | 'readwrite' }): Promise<PermissionState>;
}
interface Window {
  showDirectoryPicker(options?: { id?: string; startIn?: 'documents'; mode?: 'read' | 'readwrite' }): Promise<FileSystemDirectoryHandle>;
}
