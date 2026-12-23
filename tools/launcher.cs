using System;
using System.Diagnostics;
using System.IO;
using System.Threading;

class Launcher
{
    static void Main()
    {
        string baseDir = AppDomain.CurrentDomain.BaseDirectory;
        string gameDir = Path.Combine(baseDir, "game");

        if (!Directory.Exists(gameDir))
        {
            Console.WriteLine("ERROR: Could not find the game folder:");
            Console.WriteLine("  " + gameDir);
            Console.WriteLine("Press any key to exit.");
            Console.ReadKey(true);
            return;
        }

        Console.WriteLine("Starting They Drown server...");
        Console.WriteLine("The browser will open http://localhost:8901 shortly.");

        Thread browserThread = new Thread(delegate()
        {
            Thread.Sleep(1500);
            try
            {
                ProcessStartInfo bpsi = new ProcessStartInfo("http://localhost:8901");
                bpsi.UseShellExecute = true;
                Process.Start(bpsi);
            }
            catch
            {
                // Ignore browser-open failures; the server still runs.
            }
        });
        browserThread.IsBackground = true;
        browserThread.Start();

        ProcessStartInfo psi = new ProcessStartInfo();
        psi.FileName = "node";
        psi.Arguments = "server/server.js";
        psi.WorkingDirectory = gameDir;
        psi.UseShellExecute = false;

        try
        {
            using (Process p = Process.Start(psi))
            {
                p.WaitForExit();
            }
        }
        catch (Exception ex)
        {
            Console.WriteLine("ERROR: Could not start node. Is Node.js installed and on your PATH?");
            Console.WriteLine(ex.Message);
            Console.WriteLine("Press any key to exit.");
            Console.ReadKey(true);
            return;
        }

        Console.WriteLine("Server exited.");
    }
}