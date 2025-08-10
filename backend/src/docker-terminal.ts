import Docker from 'dockerode';
import { EventEmitter } from 'events';
import path from 'path';

export interface TerminalOptions {
  workspaceId: string;
  workingDir?: string;
  image?: string;
  memory?: number;
  cpuShares?: number;
  workspaceRoot: string;
}

export class DockerTerminal extends EventEmitter {
  private docker: Docker;
  private container: Docker.Container | null = null;
  private isRunning = false;
  private isCleaningUp = false;

  constructor() {
    super();
    this.docker = new Docker();
  }

  async createEnvironment(options: TerminalOptions): Promise<void> {
    try {
      console.log('🐳 Creating Docker container with volume mount...');
      
      // ✅ FIXED: Don't cleanup previous container during creation
      if (this.container && this.isRunning) {
        console.log('⚠️ Container already exists and running, skipping creation');
        return;
      }
      
      console.log('🔧 Testing Docker connection...');
      await this.docker.ping();
      console.log('✅ Docker connection successful');

      const hostWorkspace = path.resolve(options.workspaceRoot);
      const containerWorkspace = '/workspace';
      
      console.log(`🏗️ Creating container with volume: ${hostWorkspace} -> ${containerWorkspace}`);
      
      this.container = await this.docker.createContainer({
        Image: options.image || 'node:18-alpine',
        Cmd: ['/bin/sh'],
        WorkingDir: containerWorkspace,
        AttachStdin: true,
        AttachStdout: true,
        AttachStderr: true,
        Tty: true,
        OpenStdin: true,
        StdinOnce: false,
        Env: [
          'TERM=xterm-256color',
          'PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin'
        ],
        HostConfig: {
          Memory: options.memory || 512 * 1024 * 1024,
          AutoRemove: false, // ✅ IMPORTANT: Keep this false to prevent auto-removal
          Binds: [
            `${hostWorkspace}:${containerWorkspace}:rw`
          ],
          NetworkMode: 'bridge',
          CpuShares: options.cpuShares || 512,
          SecurityOpt: ['no-new-privileges:true']
        },
        name: `terminal-${options.workspaceId}-${Date.now()}`
      });

      console.log(`✅ Container created with ID: ${this.container.id}`);
      console.log(`📁 Volume mounted: ${hostWorkspace} <-> ${containerWorkspace}`);

      console.log('🚀 Starting container...');
      await this.container.start();
      console.log('✅ Container started successfully');

      // ✅ FIXED: Wait for container to be fully ready
      await this.waitForContainerReady();
      
      // ✅ FIXED: Set isRunning BEFORE verification
      this.isRunning = true;

      // ✅ FIXED: Verify workspace but don't fail if it doesn't work
      try {
        await this.verifyWorkspaceMount();
      } catch (error) {
        console.warn('⚠️ Workspace verification failed, but container is ready:', error);
      }

      console.log('🎉 Docker terminal is ready and persistent!');
      this.emit('ready', { message: '🚀 Terminal ready! Try: mkdir test-folder' });

    } catch (error) {
      console.error('❌ Docker container creation failed:', error);
      this.isRunning = false; // ✅ FIXED: Make sure to reset state on failure
      this.emit('error', { 
        error: `Container creation failed: ${error instanceof Error ? error.message : 'Unknown error'}` 
      });
    }
  }

  private async waitForContainerReady(): Promise<void> {
    if (!this.container) {
      throw new Error('Container not created');
    }

    console.log('⏳ Waiting for container to be ready...');
    
    // ✅ FIXED: Reduced wait time and added status checking
    await new Promise(resolve => setTimeout(resolve, 1500));
    
    // Check container status multiple times
    for (let i = 0; i < 3; i++) {
      try {
        const containerInfo = await this.container.inspect();
        if (containerInfo.State.Running) {
          console.log('✅ Container is ready for commands');
          return;
        }
        console.log(`⏳ Container not ready yet, checking again... (${i + 1}/3)`);
        await new Promise(resolve => setTimeout(resolve, 500));
      } catch (error) {
        console.warn(`⚠️ Error checking container status: ${error}`);
        if (i === 2) throw error; // Only throw on last attempt
      }
    }
    
    throw new Error('Container failed to become ready');
  }

  private async verifyWorkspaceMount(): Promise<void> {
    console.log(`📂 Verifying workspace mount...`);
    try {
      const testResult = await this.executeCommand('ls -la /workspace && pwd');
      console.log('📂 Container workspace verification successful');
      console.log('📁 Workspace contents:', testResult.stdout.split('\n').length - 1, 'items found');
    } catch (error) {
      console.error('❌ Workspace verification failed:', error);
      throw error;
    }
  }

  async executeCommand(command: string): Promise<{ stdout: string; stderr: string; exitCode: number }> {
    if (!this.container) {
      throw new Error('Container not created');
    }

    if (!this.isRunning) {
      throw new Error('Container not running');
    }

    try {
      console.log(`🔧 Executing command: ${command}`);
      
      const exec = await this.container.exec({
        Cmd: ['/bin/sh', '-c', command],
        AttachStdout: true,
        AttachStderr: true,
        Tty: false,
        WorkingDir: '/workspace'
      });

      const stream = await exec.start({ hijack: true, stdin: false });

      return new Promise((resolve, reject) => {
        let stdout = '';
        let stderr = '';

        const timeout = setTimeout(() => {
          console.warn('⚠️ Command execution timeout');
          reject(new Error('Command execution timeout'));
        }, 30000); // 30 second timeout

        stream.on('data', (chunk: Buffer) => {
          const data = chunk.toString();
          if (chunk[0] === 1) {
            stdout += data.slice(8);
          } else if (chunk[0] === 2) {
            stderr += data.slice(8);
          } else {
            stdout += data;
          }
        });

        stream.on('end', async () => {
          clearTimeout(timeout);
          try {
            const inspection = await exec.inspect();
            const exitCode = inspection.ExitCode || 0;
            console.log(`✅ Command completed with exit code: ${exitCode}`);
            resolve({
              stdout: stdout.trim(),
              stderr: stderr.trim(),
              exitCode
            });
          } catch (error) {
            reject(error);
          }
        });

        stream.on('error', (error) => {
          clearTimeout(timeout);
          console.error('❌ Stream error:', error);
          reject(error);
        });
      });

    } catch (error) {
      console.error('❌ Command execution failed:', error);
      throw error;
    }
  }

  async detectPackageManager(): Promise<string> {
    try {
      const result = await this.executeCommand('ls pnpm-lock.yaml yarn.lock package-lock.json 2>/dev/null || true');
      if (result.stdout.includes('pnpm-lock.yaml')) return 'pnpm';
      if (result.stdout.includes('yarn.lock')) return 'yarn';
      return 'npm';
    } catch {
      return 'npm';
    }
  }

  async installPackages(packages: string[], workingDir: string = '/workspace'): Promise<{ success: boolean; output: string; error?: string }> {
    try {
      const detectCommand = workingDir !== '/workspace' 
        ? `cd ${workingDir} && ls pnpm-lock.yaml yarn.lock package-lock.json 2>/dev/null || true`
        : 'ls pnpm-lock.yaml yarn.lock package-lock.json 2>/dev/null || true';
      
      const detectResult = await this.executeCommand(detectCommand);
      let packageManager = 'npm';
      if (detectResult.stdout.includes('pnpm-lock.yaml')) packageManager = 'pnpm';
      else if (detectResult.stdout.includes('yarn.lock')) packageManager = 'yarn';

      const installCmd = packageManager === 'yarn' ? 'add' : 'install';
      
      const initCommand = workingDir !== '/workspace' 
        ? `cd ${workingDir} && test -f package.json || npm init -y`
        : 'test -f package.json || npm init -y';
      
      await this.executeCommand(initCommand);
      
      const installCommand = workingDir !== '/workspace' 
        ? `cd ${workingDir} && ${packageManager} ${installCmd} ${packages.join(' ')}`
        : `${packageManager} ${installCmd} ${packages.join(' ')}`;
      
      console.log(`📦 Installing with ${packageManager} in ${workingDir}: ${packages.join(', ')}`);
      
      const result = await this.executeCommand(installCommand);

      if (result.exitCode === 0) {
        return { success: true, output: result.stdout };
      } else {
        return { success: false, output: result.stdout, error: result.stderr };
      }
    } catch (error) {
      return {
        success: false,
        output: '',
        error: error instanceof Error ? error.message : 'Unknown error'
      };
    }
  }

  async runScript(scriptName: string, workingDir: string = '/workspace'): Promise<{ success: boolean; output: string; error?: string }> {
    try {
      const detectCommand = workingDir !== '/workspace' 
        ? `cd ${workingDir} && ls pnpm-lock.yaml yarn.lock package-lock.json 2>/dev/null || true`
        : 'ls pnpm-lock.yaml yarn.lock package-lock.json 2>/dev/null || true';
      
      const detectResult = await this.executeCommand(detectCommand);
      let packageManager = 'npm';
      if (detectResult.stdout.includes('pnpm-lock.yaml')) packageManager = 'pnpm';
      else if (detectResult.stdout.includes('yarn.lock')) packageManager = 'yarn';

      const runCommand = workingDir !== '/workspace' 
        ? `cd ${workingDir} && ${packageManager} run ${scriptName}`
        : `${packageManager} run ${scriptName}`;

      const result = await this.executeCommand(runCommand);

      if (result.exitCode === 0) {
        return { success: true, output: result.stdout };
      } else {
        return { success: false, output: result.stdout, error: result.stderr };
      }
    } catch (error) {
      return {
        success: false,
        output: '',
        error: error instanceof Error ? error.message : 'Unknown error'
      };
    }
  }

  // ✅ FIXED: Only cleanup when explicitly called (like on disconnect)
  async cleanup(): Promise<void> {
    if (this.isCleaningUp) {
      console.log('🔄 Cleanup already in progress, skipping...');
      return;
    }

    if (!this.container) {
      console.log('🤷 No container to clean up');
      return;
    }

    this.isCleaningUp = true;
    this.isRunning = false; // ✅ FIXED: Set this first to prevent new commands
    
    try {
      console.log('🧹 Starting container cleanup...');
      
      try {
        console.log('🛑 Stopping container...');
        await this.container.stop({ t: 5 });
        console.log('✅ Container stopped successfully');
      } catch (stopError: any) {
        console.log('⚠️ Stop failed (container might already be stopped):', stopError.message);
      }

      await new Promise(resolve => setTimeout(resolve, 1000));

      try {
        console.log('🗑️ Removing container...');
        await this.container.remove({ force: true });
        console.log('✅ Container removed successfully');
      } catch (removeError: any) {
        if (removeError.statusCode === 409 && 
            removeError.message && 
            removeError.message.toLowerCase().includes('removal') && 
            removeError.message.toLowerCase().includes('already in progress')) {
          console.log('⚠️ Container removal already in progress, ignoring error');
        } else {
          console.error('❌ Container removal failed:', removeError.message);
        }
      }

      console.log('✅ Container cleanup completed');

    } catch (error) {
      console.error('❌ Cleanup process failed:', error);
    } finally {
      this.isCleaningUp = false;
      this.container = null; // ✅ FIXED: Clear container reference
    }
  }

  getStatus(): { isRunning: boolean; containerId?: string } {
    return {
      isRunning: this.isRunning,
      containerId: this.container?.id
    };
  }
}
