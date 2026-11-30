defmodule Dojo.Turtle do
  defstruct state: :hatch,
            path: nil,
            commands: [],
            attend: nil,
            diagnostics: [],
            source: nil,
            choices: nil,
            time: nil,
            buffer_id: nil,
            work_id: nil,
            base_id: nil

  def reflect(%{"state" => state} = body, opts) when state in ["success", "error"] do
    body
    |> Map.new(fn {k, v} -> {to_atom(k), v} end)
    |> (&struct(__MODULE__, &1)).()
    |> Map.merge(%{
      state: if(state == "success", do: :success, else: :error),
      time: System.os_time(:millisecond)
    })
    |> Map.update(:path, nil, &store(&1, opts))
    |> reflect(opts)
  end

  def reflect(%__MODULE__{} = body, %{topic: topic, class: pid}) do
    Dojo.Table.publish(pid, {__MODULE__, nil, body}, topic)
  end

  def reflect(_body, _) do
    nil
  end

  def store(path, %{id: id, clan: clan}) when is_binary(path) do
    dest_dir = Path.join([:code.priv_dir(:dojo), "static", "frames", clan])

    if !File.dir?(dest_dir) do
      File.mkdir(dest_dir)
    end

    with file when is_binary(file) <-
           DojoWeb.Utils.Base64.to_file(path, Path.join([dest_dir, id])),
         ext when byte_size(ext) > 0 <- Path.extname(file) do
      Path.join(["frames", clan, id]) <>
        ext <> "?t=#{System.os_time(:millisecond)}" <> Dojo.Cluster.Routing.asset_path_params()
    else
      _ -> nil
    end
  end

  def store(_, _) do
    nil
  end

  defp to_atom(key) when is_atom(key), do: key

  defp to_atom(key) when is_binary(key) do
    try do
      String.to_existing_atom(key)
    rescue
      ArgumentError -> key
    end
  end
end
